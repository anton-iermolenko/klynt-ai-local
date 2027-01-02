/// <reference path="../../types/webassembly.d.ts" />
/**
 * Dimension-aware image downscaling for provider-bound messages.
 *
 * The byte-size media budgets applied by `MessageBuilder` omit oversized
 * images entirely. When `maxImageEdgePx` is configured, images whose
 * longest edge exceeds the cap are downscaled first (PNG, JPEG, WebP) so
 * they can survive the byte budgets instead of being replaced by the
 * omission placeholder.
 *
 * GIFs, animated WebP containers, and JPEGs carrying a non-default EXIF
 * orientation tag keep the byte-budget-only behavior; any decode or encode
 * failure falls back to the original bytes. Resized results are memoized by
 * content hash so repeated turns over the same history do not re-encode.
 */
import { createHash } from "node:crypto";
import type {
	BasicLogger,
	ContentBlock,
	ImageContent,
	Message,
	ToolResultContent,
} from "@cline/shared";
import webpDecode, { init as initWebpDecode } from "@jsquash/webp/decode";
import webpEncode, { init as initWebpEncode } from "@jsquash/webp/encode";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import {
	WEBP_DEC_WASM_BASE64,
	WEBP_ENC_SIMD_WASM_BASE64,
} from "./webp-wasm.generated";

const RESIZABLE_MEDIA_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
]);

/** Re-encode quality for downscaled JPEG/WebP output. */
const RESIZED_IMAGE_QUALITY = 85;

/**
 * Base64 input sanity cap (~48 MB binary). Anything larger is left to the
 * byte-size budgets, which omit it anyway.
 */
const MAX_RESIZABLE_INPUT_BASE64_CHARS = 64 * 1024 * 1024;

/**
 * Refuse to allocate decode buffers for absurd dimensions claimed by a small
 * (possibly corrupt) header: 64 MP of RGBA is ~256 MB.
 */
const MAX_RESIZABLE_PIXELS = 64_000_000;

/** Memoized resize outcomes (base64 result, or null for "keep original"). */
const RESIZE_CACHE_LIMIT = 16;
const resizeCache = new Map<string, string | null>();

let webpCodecsPromise: Promise<void> | undefined;

interface DecodedRaster {
	/**
	 * RGBA pixels. `Uint8ClampedArray` covers the WebP codec's DOM-flavored
	 * `ImageData.data`; plain `Uint8Array`/`Buffer` cover pngjs and jpeg-js.
	 */
	rgba: Uint8Array | Uint8ClampedArray | Buffer;
	width: number;
	height: number;
}

export interface ParsedImageDimensions {
	width: number;
	height: number;
	/** Animated containers cannot be re-encoded as a single still frame. */
	animated: boolean;
}

/**
 * Parse image dimensions from encoded bytes without a full decode. Returns
 * undefined for unknown/corrupt containers. Exported for tests.
 */
export function parseImageDimensions(
	mediaType: string,
	buffer: Buffer,
): ParsedImageDimensions | undefined {
	switch (mediaType) {
		case "image/png":
			return parsePngDimensions(buffer);
		case "image/jpeg":
			return parseJpegDimensions(buffer);
		case "image/webp":
			return parseWebpDimensions(buffer);
		default:
			return undefined;
	}
}

/**
 * Resize a single image when its longest edge exceeds `maxEdgePx`. Returns
 * undefined when no resize was performed (unsupported type, within limits,
 * animated, or any failure) so callers can keep the original bytes.
 */
export async function resizeImageContentIfNeeded(
	image: ImageContent,
	maxEdgePx: number,
	logger?: BasicLogger,
): Promise<ImageContent | undefined> {
	if (!RESIZABLE_MEDIA_TYPES.has(image.mediaType)) {
		return undefined;
	}
	if (image.data.length > MAX_RESIZABLE_INPUT_BASE64_CHARS) {
		return undefined;
	}
	const cacheKey = resizeCacheKey(image, maxEdgePx);
	const cached = resizeCache.get(cacheKey);
	if (cached !== undefined) {
		touchResizeCache(cacheKey);
		return cached === null ? undefined : { ...image, data: cached };
	}
	const resized = await resizeImageBase64(image, maxEdgePx, logger);
	rememberResize(cacheKey, resized ?? null);
	return resized === undefined ? undefined : { ...image, data: resized };
}

/**
 * Walk messages and downscale oversized images before the MessageBuilder
 * byte budgets run. Mirrors `applyMediaBudget`'s traversal (content blocks,
 * tool_result entries, nested structured outputs) and is copy-on-write: the
 * same array reference is returned when nothing changed.
 */
export async function resizeImagesInMessages<T extends Message>(
	messages: T[],
	maxEdgePx: number | undefined,
	logger?: BasicLogger,
): Promise<T[]> {
	if (
		maxEdgePx === undefined ||
		!Number.isFinite(maxEdgePx) ||
		maxEdgePx <= 0
	) {
		return messages;
	}
	let changed = false;
	const next: T[] = [];
	for (const message of messages) {
		if (!Array.isArray(message.content)) {
			next.push(message);
			continue;
		}
		let contentChanged = false;
		const content: ContentBlock[] = [];
		for (const block of message.content) {
			const out = await resizeBlock(block, maxEdgePx, logger);
			if (out !== block) {
				contentChanged = true;
			}
			content.push(out);
		}
		if (!contentChanged) {
			next.push(message);
			continue;
		}
		changed = true;
		next.push({ ...message, content });
	}
	return changed ? next : messages;
}

/** Drop memoized resize outcomes (tests, or long-lived hosts resetting). */
export function clearImageResizeCache(): void {
	resizeCache.clear();
}

async function resizeBlock(
	block: ContentBlock,
	maxEdgePx: number,
	logger?: BasicLogger,
): Promise<ContentBlock> {
	if (isImageContentWithData(block)) {
		const resized = await resizeImageContentIfNeeded(block, maxEdgePx, logger);
		return resized ?? block;
	}
	if (block.type !== "tool_result" || typeof block.content === "string") {
		return block;
	}
	let changed = false;
	const content = [];
	for (const entry of block.content) {
		const out = await resizeToolResultEntry(entry, maxEdgePx, logger);
		if (out !== entry) {
			changed = true;
		}
		content.push(out as (typeof block.content)[number]);
	}
	return changed
		? { ...block, content: content as ToolResultContent["content"] }
		: block;
}

async function resizeToolResultEntry(
	entry: unknown,
	maxEdgePx: number,
	logger?: BasicLogger,
): Promise<unknown> {
	if (isImageContentWithData(entry)) {
		const resized = await resizeImageContentIfNeeded(entry, maxEdgePx, logger);
		return resized ?? entry;
	}
	if (isStructuredToolResultEntry(entry)) {
		return resizeNestedMedia(entry, maxEdgePx, logger);
	}
	return entry;
}

async function resizeNestedMedia(
	value: unknown,
	maxEdgePx: number,
	logger?: BasicLogger,
): Promise<unknown> {
	if (isImageContentWithData(value)) {
		const resized = await resizeImageContentIfNeeded(value, maxEdgePx, logger);
		return resized ?? value;
	}
	if (Array.isArray(value)) {
		let changed = false;
		const next: unknown[] = [];
		for (const item of value) {
			const out = await resizeNestedMedia(item, maxEdgePx, logger);
			if (out !== item) {
				changed = true;
			}
			next.push(out);
		}
		return changed ? next : value;
	}
	if (value !== null && typeof value === "object") {
		let changed = false;
		const next: Record<string, unknown> = {};
		for (const [key, item] of Object.entries(value)) {
			const out = await resizeNestedMedia(item, maxEdgePx, logger);
			if (out !== item) {
				changed = true;
			}
			next[key] = out;
		}
		return changed ? next : value;
	}
	return value;
}

async function resizeImageBase64(
	image: ImageContent,
	maxEdgePx: number,
	logger?: BasicLogger,
): Promise<string | undefined> {
	try {
		const buffer = Buffer.from(image.data, "base64");
		const dimensions = parseImageDimensions(image.mediaType, buffer);
		if (!dimensions || dimensions.width === 0 || dimensions.height === 0) {
			return undefined;
		}
		if (dimensions.animated) {
			logger?.debug("Image resize skipped: animated container", {
				mediaType: image.mediaType,
			});
			return undefined;
		}
		if (
			dimensions.width * dimensions.height > MAX_RESIZABLE_PIXELS ||
			Math.max(dimensions.width, dimensions.height) <= maxEdgePx
		) {
			return undefined;
		}
		if (
			image.mediaType === "image/jpeg" &&
			jpegExifOrientationIsNonDefault(buffer)
		) {
			// Re-encoding drops the EXIF block; without applying the stored
			// orientation the model would see a rotated image. Leave such
			// JPEGs to the byte-size budgets instead.
			logger?.debug("Image resize skipped: EXIF orientation", {
				mediaType: image.mediaType,
			});
			return undefined;
		}
		switch (image.mediaType) {
			case "image/png": {
				const raster = decodePngToRaster(buffer);
				const target = resizeTarget(raster, maxEdgePx);
				if (!target) {
					return undefined;
				}
				const downscaled = downscaleRgba(
					raster.rgba,
					raster.width,
					raster.height,
					target.width,
					target.height,
				);
				return encodePngFromRaster(downscaled, target);
			}
			case "image/jpeg": {
				const raster = decodeJpegToRaster(buffer);
				const target = resizeTarget(raster, maxEdgePx);
				if (!target) {
					return undefined;
				}
				const downscaled = downscaleRgba(
					raster.rgba,
					raster.width,
					raster.height,
					target.width,
					target.height,
				);
				const encoded = jpeg.encode(
					{
						data: Buffer.from(downscaled),
						width: target.width,
						height: target.height,
					},
					RESIZED_IMAGE_QUALITY,
				);
				return Buffer.from(encoded.data).toString("base64");
			}
			case "image/webp": {
				const raster = await decodeWebpToRaster(buffer);
				const target = resizeTarget(raster, maxEdgePx);
				if (!target) {
					return undefined;
				}
				const downscaled = downscaleRgba(
					raster.rgba,
					raster.width,
					raster.height,
					target.width,
					target.height,
				);
				const encoded = await encodeWebpFromRaster(downscaled, target);
				return encoded;
			}
			default:
				return undefined;
		}
	} catch (error) {
		logger?.debug("Image resize failed; keeping original bytes", {
			mediaType: image.mediaType,
			error: error instanceof Error ? error.message : String(error),
		});
		return undefined;
	}
}

function resizeTarget(
	raster: DecodedRaster,
	maxEdgePx: number,
): { width: number; height: number } | undefined {
	const longestEdge = Math.max(raster.width, raster.height);
	if (longestEdge <= maxEdgePx) {
		return undefined;
	}
	const scale = maxEdgePx / longestEdge;
	return {
		width: Math.max(1, Math.round(raster.width * scale)),
		height: Math.max(1, Math.round(raster.height * scale)),
	};
}

/**
 * Area-average (box filter) downscale of RGBA pixels. Integer source boxes
 * per destination pixel; adequate for the 2-6x reductions this feature
 * performs on screenshots and photos.
 */
function downscaleRgba(
	src: Uint8Array | Uint8ClampedArray | Buffer,
	srcWidth: number,
	srcHeight: number,
	dstWidth: number,
	dstHeight: number,
): Uint8ClampedArray<ArrayBuffer> {
	const dst = new Uint8ClampedArray(dstWidth * dstHeight * 4);
	const xRatio = srcWidth / dstWidth;
	const yRatio = srcHeight / dstHeight;
	for (let dstY = 0; dstY < dstHeight; dstY += 1) {
		const sourceY0 = Math.floor(dstY * yRatio);
		const sourceY1 = Math.max(sourceY0 + 1, Math.floor((dstY + 1) * yRatio));
		for (let dstX = 0; dstX < dstWidth; dstX += 1) {
			const sourceX0 = Math.floor(dstX * xRatio);
			const sourceX1 = Math.max(sourceX0 + 1, Math.floor((dstX + 1) * xRatio));
			let red = 0;
			let green = 0;
			let blue = 0;
			let alpha = 0;
			let samples = 0;
			for (
				let sourceY = sourceY0;
				sourceY < sourceY1 && sourceY < srcHeight;
				sourceY += 1
			) {
				const rowOffset = sourceY * srcWidth;
				for (
					let sourceX = sourceX0;
					sourceX < sourceX1 && sourceX < srcWidth;
					sourceX += 1
				) {
					const index = (rowOffset + sourceX) * 4;
					red += src[index];
					green += src[index + 1];
					blue += src[index + 2];
					alpha += src[index + 3];
					samples += 1;
				}
			}
			if (samples === 0) {
				continue;
			}
			const targetIndex = (dstY * dstWidth + dstX) * 4;
			dst[targetIndex] = red / samples;
			dst[targetIndex + 1] = green / samples;
			dst[targetIndex + 2] = blue / samples;
			dst[targetIndex + 3] = alpha / samples;
		}
	}
	return dst;
}

function decodePngToRaster(buffer: Buffer): DecodedRaster {
	// pngjs normalizes color type/bit depth to 8-bit RGBA on read.
	const png = PNG.sync.read(buffer);
	return { rgba: png.data, width: png.width, height: png.height };
}

function encodePngFromRaster(
	downscaled: Uint8ClampedArray<ArrayBuffer>,
	target: { width: number; height: number },
): string {
	const png = new PNG({ width: target.width, height: target.height });
	// @types/pngjs omits `data` from the constructor options even though the
	// runtime accepts it; assign the public property instead.
	png.data = Buffer.from(downscaled);
	return PNG.sync.write(png).toString("base64");
}

function decodeJpegToRaster(buffer: Buffer): DecodedRaster {
	const decoded = jpeg.decode(buffer, {
		useTArray: true,
		formatAsRGBA: true,
	});
	return {
		rgba: decoded.data,
		width: decoded.width,
		height: decoded.height,
	};
}

async function decodeWebpToRaster(buffer: Buffer): Promise<DecodedRaster> {
	await ensureWebpCodecs();
	// Copy into a dedicated ArrayBuffer: Node pools Buffer allocations, so
	// `buffer.buffer` may be offset into a pool (or be SharedArrayBuffer).
	const arrayBuffer = new ArrayBuffer(buffer.byteLength);
	new Uint8Array(arrayBuffer).set(buffer);
	const decoded = await webpDecode(arrayBuffer);
	return {
		rgba: decoded.data,
		width: decoded.width,
		height: decoded.height,
	};
}

async function encodeWebpFromRaster(
	downscaled: Uint8ClampedArray<ArrayBuffer>,
	target: { width: number; height: number },
): Promise<string> {
	await ensureWebpCodecs();
	const encoded = await webpEncode(
		{
			data: downscaled,
			width: target.width,
			height: target.height,
			// Required by the DOM ImageData type (TS >= 5.9 lib.dom); the
			// rasters decoded here are plain sRGB.
			colorSpace: "srgb",
		},
		{ quality: RESIZED_IMAGE_QUALITY },
	);
	return Buffer.from(encoded).toString("base64");
}

async function ensureWebpCodecs(): Promise<void> {
	webpCodecsPromise ??= compileWebpCodecs();
	try {
		await webpCodecsPromise;
	} catch (error) {
		// Drop the memo so a later turn can retry instead of permanently
		// disabling WebP resizing after one failure.
		webpCodecsPromise = undefined;
		throw error;
	}
}

async function compileWebpCodecs(): Promise<void> {
	const [decoderModule, encoderModule] = await Promise.all([
		WebAssembly.compile(Buffer.from(WEBP_DEC_WASM_BASE64.join(""), "base64")),
		WebAssembly.compile(
			Buffer.from(WEBP_ENC_SIMD_WASM_BASE64.join(""), "base64"),
		),
	]);
	await Promise.all([
		initWebpDecode({ module: decoderModule }),
		initWebpEncode({ module: encoderModule }),
	]);
}

function parsePngDimensions(buffer: Buffer): ParsedImageDimensions | undefined {
	if (
		buffer.length < 24 ||
		buffer.readUInt32BE(0) !== 0x89504e47 ||
		buffer.toString("ascii", 12, 16) !== "IHDR"
	) {
		return undefined;
	}
	return {
		width: buffer.readUInt32BE(16),
		height: buffer.readUInt32BE(20),
		animated: false,
	};
}

function parseJpegDimensions(
	buffer: Buffer,
): ParsedImageDimensions | undefined {
	if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
		return undefined;
	}
	let offset = 2;
	while (offset + 1 < buffer.length) {
		if (buffer[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		const marker = buffer[offset + 1];
		if (marker === 0xff) {
			offset += 1;
			continue;
		}
		// Standalone markers carry no length-prefixed payload.
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
			offset += 2;
			continue;
		}
		if (offset + 4 > buffer.length) {
			return undefined;
		}
		const segmentLength = buffer.readUInt16BE(offset + 2);
		// SOF0..SOF15 except DHT (0xC4), JPG (0xC8) and DAC (0xCC).
		if (
			marker >= 0xc0 &&
			marker <= 0xcf &&
			marker !== 0xc4 &&
			marker !== 0xc8 &&
			marker !== 0xcc
		) {
			if (offset + 9 > buffer.length) {
				return undefined;
			}
			return {
				width: buffer.readUInt16BE(offset + 7),
				height: buffer.readUInt16BE(offset + 5),
				animated: false,
			};
		}
		if (segmentLength < 2) {
			return undefined;
		}
		offset += 2 + segmentLength;
	}
	return undefined;
}

function parseWebpDimensions(
	buffer: Buffer,
): ParsedImageDimensions | undefined {
	if (
		buffer.length < 30 ||
		buffer.toString("ascii", 0, 4) !== "RIFF" ||
		buffer.toString("ascii", 8, 12) !== "WEBP"
	) {
		return undefined;
	}
	let width = 0;
	let height = 0;
	let animated = false;
	let offset = 12;
	while (offset + 8 <= buffer.length) {
		const fourcc = buffer.toString("ascii", offset, offset + 4);
		const chunkSize = buffer.readUIntLE(offset + 4, 3);
		const dataOffset = offset + 8;
		if (fourcc === "ANIM" || fourcc === "ANMF") {
			animated = true;
		} else if (fourcc === "VP8X") {
			if (dataOffset + 10 > buffer.length) {
				break;
			}
			// Flags byte bit 1 (0x02) marks an animated container.
			if ((buffer[dataOffset] & 0x02) !== 0) {
				animated = true;
			}
			width = buffer.readUIntLE(dataOffset + 4, 3) + 1;
			height = buffer.readUIntLE(dataOffset + 7, 3) + 1;
		} else if (fourcc === "VP8 " && width === 0) {
			// Lossy frame: 3-byte tag, 0x9D 0x01 0x2A sync code, then
			// little-endian 14-bit width/height.
			if (
				dataOffset + 10 > buffer.length ||
				buffer[dataOffset + 3] !== 0x9d ||
				buffer[dataOffset + 4] !== 0x01 ||
				buffer[dataOffset + 5] !== 0x2a
			) {
				break;
			}
			width = buffer.readUIntLE(dataOffset + 6, 2) & 0x3fff;
			height = buffer.readUIntLE(dataOffset + 8, 2) & 0x3fff;
		} else if (fourcc === "VP8L" && width === 0) {
			// Lossless frame: 0x2F signature, then 28 bits packed as
			// (width - 1) | ((height - 1) << 14).
			if (dataOffset + 5 > buffer.length || buffer[dataOffset] !== 0x2f) {
				break;
			}
			const bits = buffer.readUIntLE(dataOffset + 1, 4);
			width = (bits & 0x3fff) + 1;
			height = ((bits >>> 14) & 0x3fff) + 1;
		}
		if (width > 0 && height > 0 && animated) {
			// ANMF frame chunks can follow the first frame; keep walking so
			// the animated flag is reliable even when the first frame chunk
			// came before them.
			break;
		}
		offset = dataOffset + chunkSize + (chunkSize % 2);
		if (offset > buffer.length) {
			break;
		}
	}
	if (width === 0 || height === 0) {
		return undefined;
	}
	return { width, height, animated };
}

/**
 * True when a JPEG carries an EXIF orientation tag other than 1 (normal).
 * Parsing is deliberately conservative: anything unparseable is treated as
 * "no orientation tag" so ordinary screenshots keep resizing.
 */
function jpegExifOrientationIsNonDefault(buffer: Buffer): boolean {
	let offset = 2;
	while (offset + 4 <= buffer.length) {
		if (buffer[offset] !== 0xff) {
			return false;
		}
		const marker = buffer[offset + 1];
		// SOS (0xDA) / EOI (0xD9): metadata segments are done.
		if (marker === 0xda || marker === 0xd9) {
			return false;
		}
		const segmentLength = buffer.readUInt16BE(offset + 2);
		if (
			marker === 0xe1 &&
			segmentLength >= 8 &&
			buffer.toString("latin1", offset + 4, offset + 8) === "Exif" &&
			buffer[offset + 8] === 0x00 &&
			buffer[offset + 9] === 0x00
		) {
			return readExifOrientation(buffer, offset + 10) !== 1;
		}
		if (segmentLength < 2) {
			return false;
		}
		offset += 2 + segmentLength;
	}
	return false;
}

function readExifOrientation(buffer: Buffer, tiffStart: number): number {
	if (tiffStart + 8 > buffer.length) {
		return 1;
	}
	const byteOrder = buffer.toString("latin1", tiffStart, tiffStart + 2);
	const littleEndian = byteOrder === "II";
	if (!littleEndian && byteOrder !== "MM") {
		return 1;
	}
	const readUInt16 = (offset: number): number =>
		littleEndian ? buffer.readUIntLE(offset, 2) : buffer.readUIntBE(offset, 2);
	const readUInt32 = (offset: number): number =>
		littleEndian ? buffer.readUIntLE(offset, 4) : buffer.readUIntBE(offset, 4);
	if (readUInt16(tiffStart + 2) !== 42) {
		return 1;
	}
	const ifdOffset = tiffStart + readUInt32(tiffStart + 4);
	if (ifdOffset + 2 > buffer.length) {
		return 1;
	}
	const entryCount = readUInt16(ifdOffset);
	for (let index = 0; index < entryCount; index += 1) {
		const entryOffset = ifdOffset + 2 + index * 12;
		if (entryOffset + 12 > buffer.length) {
			return 1;
		}
		if (readUInt16(entryOffset) === 0x0112) {
			// Orientation is a SHORT; its value lives in the first two bytes
			// of the entry's 4-byte value field.
			return readUInt16(entryOffset + 8);
		}
	}
	return 1;
}

function resizeCacheKey(image: ImageContent, maxEdgePx: number): string {
	return createHash("sha256")
		.update(`${image.mediaType}\u0000${maxEdgePx}\u0000${image.data}`)
		.digest("hex");
}

function rememberResize(cacheKey: string, value: string | null): void {
	if (resizeCache.has(cacheKey)) {
		resizeCache.delete(cacheKey);
	}
	resizeCache.set(cacheKey, value);
	while (resizeCache.size > RESIZE_CACHE_LIMIT) {
		const oldest = resizeCache.keys().next();
		if (oldest.done) {
			break;
		}
		resizeCache.delete(oldest.value);
	}
}

function touchResizeCache(cacheKey: string): void {
	if (!resizeCache.has(cacheKey)) {
		return;
	}
	const value = resizeCache.get(cacheKey) ?? null;
	resizeCache.delete(cacheKey);
	resizeCache.set(cacheKey, value);
}

function isImageContentWithData(value: unknown): value is ImageContent {
	return (
		value !== null &&
		typeof value === "object" &&
		(value as { type?: unknown }).type === "image" &&
		typeof (value as { data?: unknown }).data === "string" &&
		typeof (value as { mediaType?: unknown }).mediaType === "string"
	);
}

function isStructuredToolResultEntry(entry: unknown): boolean {
	if (entry === null || typeof entry !== "object") {
		return false;
	}
	const type = (entry as { type?: unknown }).type;
	return type !== "text" && type !== "image" && type !== "file";
}
