import type { ContentBlock, ImageContent, Message } from "@cline/shared";
import webpDecode, { init as initWebpDecode } from "@jsquash/webp/decode";
import webpEncode, { init as initWebpEncode } from "@jsquash/webp/encode";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { beforeEach, describe, expect, it } from "vitest";
import {
	clearImageResizeCache,
	parseImageDimensions,
	resizeImageContentIfNeeded,
	resizeImagesInMessages,
} from "./image-resize";
import {
	WEBP_DEC_WASM_BASE64,
	WEBP_ENC_SIMD_WASM_BASE64,
} from "./webp-wasm.generated";

// Fixtures use a compressible gradient so PNG/JPEG encoding stays fast.
const WIDTH = 2048;
const HEIGHT = 1024;
const MAX_EDGE = 1024;

function gradientRaster(width: number, height: number): Buffer {
	const data = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const index = (y * width + x) * 4;
			data[index] = x & 0xff;
			data[index + 1] = y & 0xff;
			data[index + 2] = 128;
			data[index + 3] = 255;
		}
	}
	return data;
}

function solidRaster(width: number, height: number, value: number): Buffer {
	const data = Buffer.alloc(width * height * 4);
	for (let index = 0; index < data.length; index += 4) {
		data[index] = value;
		data[index + 1] = value;
		data[index + 2] = value;
		data[index + 3] = 255;
	}
	return data;
}

function pngFixture(
	raster = gradientRaster(WIDTH, HEIGHT),
	width = WIDTH,
	height = HEIGHT,
): string {
	const png = new PNG({ width, height });
	png.data = raster;
	return PNG.sync.write(png).toString("base64");
}

function jpegFixture(): string {
	const encoded = jpeg.encode(
		{ data: gradientRaster(WIDTH, HEIGHT), width: WIDTH, height: HEIGHT },
		90,
	);
	return Buffer.from(encoded.data).toString("base64");
}

/**
 * Inject an APP1/Exif segment carrying an orientation tag into a real JPEG,
 * right after SOI. jpeg-js skips unknown markers, so the file still decodes.
 */
function jpegWithExifOrientationFixture(orientation: number): string {
	const base = Buffer.from(jpegFixture(), "base64");
	const tiff = Buffer.alloc(8 + 2 + 12 + 4);
	tiff.write("II", 0, "latin1");
	tiff.writeUIntLE(42, 2, 2);
	tiff.writeUIntLE(8, 4, 4); // IFD starts right after the header
	tiff.writeUIntLE(1, 8, 2); // one entry
	tiff.writeUIntLE(0x0112, 10, 2); // Orientation tag
	tiff.writeUIntLE(3, 12, 2); // SHORT
	tiff.writeUIntLE(1, 14, 4); // count
	tiff.writeUIntLE(orientation, 18, 2); // value
	const exifPayload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
	const app1 = Buffer.alloc(4 + exifPayload.length);
	app1[0] = 0xff;
	app1[1] = 0xe1;
	app1.writeUIntBE(exifPayload.length + 2, 2, 2);
	exifPayload.copy(app1, 4);
	return Buffer.concat([base.subarray(0, 2), app1, base.subarray(2)]).toString(
		"base64",
	);
}

/** Minimal RIFF/WEBP container: VP8X chunk with the animation flag set. */
function animatedWebpFixture(): string {
	const vp8x = Buffer.alloc(8 + 10);
	vp8x.write("VP8X", 0, "latin1");
	vp8x.writeUIntLE(10, 4, 3);
	vp8x[8] = 0x02; // flags: animation
	vp8x.writeUIntLE(WIDTH - 1, 12, 3);
	vp8x.writeUIntLE(HEIGHT - 1, 15, 3);
	const header = Buffer.alloc(12);
	header.write("RIFF", 0, "latin1");
	header.writeUIntLE(4 + vp8x.length, 4, 3);
	header.write("WEBP", 8, "latin1");
	return Buffer.concat([header, vp8x]).toString("base64");
}

let webpCodecInit: Promise<void> | undefined;

async function initEmbeddedWebpCodecs(): Promise<void> {
	webpCodecInit ??= (async () => {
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
	})();
	await webpCodecInit;
}

async function webpFixture(): Promise<string> {
	await initEmbeddedWebpCodecs();
	const encoded = await webpEncode(
		{
			data: new Uint8ClampedArray(gradientRaster(WIDTH, HEIGHT)),
			width: WIDTH,
			height: HEIGHT,
		},
		{ quality: 90 },
	);
	return Buffer.from(encoded).toString("base64");
}

function image(data: string, mediaType: string): ImageContent {
	return { type: "image", data, mediaType };
}

function decodePngDimensions(base64: string) {
	return parseImageDimensions("image/png", Buffer.from(base64, "base64"));
}

beforeEach(() => {
	clearImageResizeCache();
});

describe("parseImageDimensions", () => {
	it("reads PNG, JPEG and WebP headers", () => {
		expect(
			parseImageDimensions("image/png", Buffer.from(pngFixture(), "base64")),
		).toEqual({
			width: WIDTH,
			height: HEIGHT,
			animated: false,
		});
		expect(
			parseImageDimensions("image/jpeg", Buffer.from(jpegFixture(), "base64")),
		).toEqual({ width: WIDTH, height: HEIGHT, animated: false });
	});

	it("flags animated WebP containers", () => {
		expect(
			parseImageDimensions(
				"image/webp",
				Buffer.from(animatedWebpFixture(), "base64"),
			),
		).toEqual({ width: WIDTH, height: HEIGHT, animated: true });
	});

	it("returns undefined for unknown or corrupt containers", () => {
		expect(
			parseImageDimensions("image/gif", Buffer.from("GIF89a")),
		).toBeUndefined();
		expect(
			parseImageDimensions("image/png", Buffer.from("not an image")),
		).toBeUndefined();
	});
});

describe("resizeImageContentIfNeeded", () => {
	it("downscales oversized PNGs preserving the aspect ratio", async () => {
		const data = pngFixture();
		const out = await resizeImageContentIfNeeded(
			image(data, "image/png"),
			MAX_EDGE,
		);
		expect(out).toBeDefined();
		expect(out?.mediaType).toBe("image/png");
		expect(out?.data).not.toBe(data);
		expect(decodePngDimensions(out!.data)).toEqual({
			width: MAX_EDGE,
			height: Math.round((HEIGHT * MAX_EDGE) / WIDTH),
			animated: false,
		});
	});

	it("keeps solid colors after a box-filter downscale", async () => {
		const out = await resizeImageContentIfNeeded(
			image(pngFixture(solidRaster(WIDTH, HEIGHT, 200)), "image/png"),
			512,
		);
		expect(out).toBeDefined();
		const decoded = PNG.sync.read(Buffer.from(out!.data, "base64"));
		expect(decoded.width).toBe(512);
		expect(decoded.height).toBe(256);
		for (let index = 0; index < decoded.data.length; index += 4) {
			expect(decoded.data[index]).toBe(200);
		}
	});

	it("downscales oversized JPEGs", async () => {
		const out = await resizeImageContentIfNeeded(
			image(jpegFixture(), "image/jpeg"),
			MAX_EDGE,
		);
		expect(out).toBeDefined();
		expect(
			parseImageDimensions("image/jpeg", Buffer.from(out!.data, "base64")),
		).toEqual({
			width: MAX_EDGE,
			height: Math.round((HEIGHT * MAX_EDGE) / WIDTH),
			animated: false,
		});
	});

	it("downscales oversized WebPs through the embedded wasm codecs", async () => {
		const out = await resizeImageContentIfNeeded(
			image(await webpFixture(), "image/webp"),
			MAX_EDGE,
		);
		expect(out).toBeDefined();
		const buffer = Buffer.from(out!.data, "base64");
		expect(parseImageDimensions("image/webp", buffer)).toEqual({
			width: MAX_EDGE,
			height: Math.round((HEIGHT * MAX_EDGE) / WIDTH),
			animated: false,
		});
		// The resized payload must decode back to the expected raster.
		const arrayBuffer = new ArrayBuffer(buffer.byteLength);
		new Uint8Array(arrayBuffer).set(buffer);
		const decoded = await webpDecode(arrayBuffer);
		expect(decoded.width).toBe(MAX_EDGE);
		expect(decoded.height).toBe(Math.round((HEIGHT * MAX_EDGE) / WIDTH));
	});

	it("leaves images within the cap untouched", async () => {
		const small = pngFixture(gradientRaster(512, 256), 512, 256);
		const out = await resizeImageContentIfNeeded(
			image(small, "image/png"),
			MAX_EDGE,
		);
		expect(out).toBeUndefined();
	});

	it("skips GIFs, animated WebP and corrupt payloads", async () => {
		expect(
			await resizeImageContentIfNeeded(
				image(Buffer.from("GIF89a").toString("base64"), "image/gif"),
				MAX_EDGE,
			),
		).toBeUndefined();
		expect(
			await resizeImageContentIfNeeded(
				image(animatedWebpFixture(), "image/webp"),
				MAX_EDGE,
			),
		).toBeUndefined();
		expect(
			await resizeImageContentIfNeeded(
				image(Buffer.from("corrupt").toString("base64"), "image/png"),
				MAX_EDGE,
			),
		).toBeUndefined();
	});

	it("skips JPEGs whose EXIF orientation is not normal", async () => {
		// Re-encoding would drop the EXIF block and rotate the picture.
		expect(
			await resizeImageContentIfNeeded(
				image(jpegWithExifOrientationFixture(6), "image/jpeg"),
				MAX_EDGE,
			),
		).toBeUndefined();
		// Normal orientation (1) still resizes.
		expect(
			await resizeImageContentIfNeeded(
				image(jpegWithExifOrientationFixture(1), "image/jpeg"),
				MAX_EDGE,
			),
		).toBeDefined();
	});

	it("refuses to decode implausibly large claimed dimensions", async () => {
		const header = Buffer.alloc(24);
		header.writeUInt32BE(0x89504e47, 0);
		header.writeUInt32BE(0x0d0a1a0a, 4);
		header.write("IHDR", 12, "latin1");
		header.writeUInt32BE(30_000, 16);
		header.writeUInt32BE(30_000, 20);
		expect(
			await resizeImageContentIfNeeded(
				image(header.toString("base64"), "image/png"),
				MAX_EDGE,
			),
		).toBeUndefined();
	});

	it("memoizes resize results by content", async () => {
		const content = image(pngFixture(), "image/png");
		const first = await resizeImageContentIfNeeded(content, MAX_EDGE);
		const second = await resizeImageContentIfNeeded(content, MAX_EDGE);
		expect(first?.data).toBe(second?.data);
		clearImageResizeCache();
		const third = await resizeImageContentIfNeeded(content, MAX_EDGE);
		expect(third?.data).toBe(first?.data);
	});
});

describe("resizeImagesInMessages", () => {
	it("resizes image blocks copy-on-write", async () => {
		const messages: Message[] = [
			{
				role: "user",
				content: [image(pngFixture(), "image/png")],
			},
		];
		const out = await resizeImagesInMessages(messages, MAX_EDGE);
		expect(out).not.toBe(messages);
		const block = (out[0].content as ContentBlock[])[0];
		expect(block.type).toBe("image");
		expect(decodePngDimensions((block as ImageContent).data)?.width).toBe(
			MAX_EDGE,
		);
	});

	it("resizes images inside tool_result content", async () => {
		const messages = [
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						toolUseId: "toolu_1",
						content: [image(pngFixture(), "image/png")],
					},
				],
			},
		] as unknown as Message[];
		const out = await resizeImagesInMessages(messages, MAX_EDGE);
		expect(out).not.toBe(messages);
		const result = (out[0].content as ContentBlock[])[0] as {
			content: ImageContent[];
		};
		expect(decodePngDimensions(result.content[0].data)?.width).toBe(MAX_EDGE);
	});

	it("resizes images nested in structured tool results", async () => {
		const messages = [
			{
				role: "user",
				content: [
					{
						type: "tool_result",
						toolUseId: "toolu_1",
						content: [
							{
								type: "screenshot",
								payload: {
									images: [image(pngFixture(), "image/png")],
								},
							},
						],
					},
				],
			},
		] as unknown as Message[];
		const out = await resizeImagesInMessages(messages, MAX_EDGE);
		expect(out).not.toBe(messages);
		const entry = (out[0].content as ContentBlock[])[0] as unknown as {
			content: { payload: { images: ImageContent[] } }[];
		};
		expect(
			decodePngDimensions(entry.content[0].payload.images[0].data)?.width,
		).toBe(MAX_EDGE);
	});

	it("is a no-op without a configured cap or when nothing is oversized", async () => {
		const messages: Message[] = [
			{ role: "user", content: "hello" },
			{
				role: "user",
				content: [
					image(pngFixture(gradientRaster(64, 64), 64, 64), "image/png"),
				],
			},
		];
		expect(await resizeImagesInMessages(messages, undefined)).toBe(messages);
		expect(await resizeImagesInMessages(messages, 0)).toBe(messages);
		expect(await resizeImagesInMessages(messages, MAX_EDGE)).toBe(messages);
	});
});
