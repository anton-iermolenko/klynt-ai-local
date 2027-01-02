#!/usr/bin/env bun

/**
 * Package the compiled Windows CLI as the release / Scoop archive.
 *
 * The archive mirrors the Linux release tarball's file set:
 *
 *   klynt-ai-local-<version>-windows-amd64/bin/klynt.exe
 *   klynt-ai-local-<version>-windows-amd64/package.json
 *   klynt-ai-local-<version>-windows-amd64/THIRD_PARTY_NOTICES.txt
 *   klynt-ai-local-<version>-windows-amd64/source-provenance.json (release builds)
 *   klynt-ai-local-<version>-windows-amd64/LICENSE
 *
 * The zip is written here rather than by an external tool so a Windows
 * workstation and the Linux release runner produce the same archive: entries
 * are sorted and every file carries the same fixed DOS timestamp, which keeps
 * the SHA-256 stable for identical inputs.
 *
 * Usage (from the repository root):
 *   bun local/package-cli-windows.ts
 *   bun local/package-cli-windows.ts --version 2026.12.45 --dir apps/cli/dist/cli-windows-x64
 */

import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";

const rootDir = resolve(import.meta.dir, "..");
const PLATFORM = "windows-amd64";

interface Options {
	version?: string;
	dir: string;
	outDir: string;
}

function parseOptions(args: readonly string[]): Options {
	const options: Options = {
		dir: join(rootDir, "apps/cli/dist/cli-windows-x64"),
		outDir: join(rootDir, "dist/klynt-release"),
	};
	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		const value = args[index + 1];
		if (arg === "--version" && value) {
			options.version = value;
			index++;
		} else if (arg === "--dir" && value) {
			options.dir = resolve(value);
			index++;
		} else if (arg === "--out" && value) {
			options.outDir = resolve(value);
			index++;
		} else {
			throw new Error(`Unknown or incomplete option: ${arg}`);
		}
	}
	return options;
}

interface ZipEntry {
	name: string;
	data: Uint8Array;
}

// ZIP stores MS-DOS timestamps. 1980-01-01 00:00:00 is the earliest value the
// format can represent and matches the epoch deterministic zip writers use.
const DOS_TIME = 0;
const DOS_DATE = 0x0021;
const FLAG_UTF8_NAMES = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

function buildZip(entries: ZipEntry[]): Buffer {
	const localParts: Buffer[] = [];
	const centralParts: Buffer[] = [];
	let offset = 0;
	for (const entry of entries) {
		const nameBytes = Buffer.from(entry.name, "utf8");
		const crc = Bun.hash.crc32(entry.data) >>> 0;
		const deflated = deflateRawSync(entry.data, { level: 9 });
		const store = deflated.length >= entry.data.length;
		const payload = store ? entry.data : deflated;
		const method = store ? METHOD_STORE : METHOD_DEFLATE;

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(FLAG_UTF8_NAMES, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt16LE(DOS_TIME, 10);
		local.writeUInt16LE(DOS_DATE, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(payload.length, 18);
		local.writeUInt32LE(entry.data.length, 22);
		local.writeUInt16LE(nameBytes.length, 26);
		local.writeUInt16LE(0, 28);
		localParts.push(local, nameBytes, Buffer.from(payload));

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(FLAG_UTF8_NAMES, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt16LE(DOS_TIME, 12);
		central.writeUInt16LE(DOS_DATE, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(payload.length, 20);
		central.writeUInt32LE(entry.data.length, 24);
		central.writeUInt16LE(nameBytes.length, 28);
		central.writeUInt16LE(0, 30);
		central.writeUInt16LE(0, 32);
		central.writeUInt16LE(0, 34);
		central.writeUInt16LE(0, 36);
		central.writeUInt32LE(0, 38);
		central.writeUInt32LE(offset, 42);
		centralParts.push(central, nameBytes);

		offset += local.length + nameBytes.length + payload.length;
	}

	const centralSize = centralParts.reduce(
		(total, part) => total + part.length,
		0,
	);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(0, 4);
	end.writeUInt16LE(0, 6);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	end.writeUInt16LE(0, 20);

	return Buffer.concat([...localParts, ...centralParts, end]);
}

function readRequired(path: string, description: string): Buffer {
	if (!existsSync(path)) {
		throw new Error(
			`Missing ${description}: ${path}. Build the Windows CLI first: bun apps/cli/script/build.ts --single --skip-install --skip-sdk-build`,
		);
	}
	return readFileSync(path);
}

const options = parseOptions(process.argv.slice(2));
const manifest = JSON.parse(
	readFileSync(join(options.dir, "package.json"), "utf8"),
) as { name?: string; version?: string };
if (manifest.name !== "@cline/cli-windows-x64") {
	throw new Error(
		`Expected the Windows CLI package in ${options.dir}, found ${String(manifest.name)}`,
	);
}
const version = options.version ?? manifest.version;
if (!version) {
	throw new Error("No version: pass --version or build the CLI first");
}

const binary = readRequired(
	join(options.dir, "bin/klynt.exe"),
	"Windows CLI binary",
);
if (binary.subarray(0, 2).toString("latin1") !== "MZ") {
	throw new Error(
		`${join(options.dir, "bin/klynt.exe")} is not a Windows executable; refusing to package it as ${PLATFORM}`,
	);
}

const archiveName = `klynt-ai-local-${version}-${PLATFORM}`;
const prefix = `${archiveName}/`;
const files: { relative: string; data: Uint8Array }[] = [
	{ relative: "bin/klynt.exe", data: binary },
	{
		relative: "package.json",
		data: readRequired(join(options.dir, "package.json"), "package manifest"),
	},
	{
		relative: "THIRD_PARTY_NOTICES.txt",
		data: readRequired(
			join(options.dir, "THIRD_PARTY_NOTICES.txt"),
			"third-party notices",
		),
	},
	{
		relative: "LICENSE",
		data: readRequired(join(rootDir, "LICENSE"), "repository license"),
	},
];
const provenancePath = join(options.dir, "source-provenance.json");
if (existsSync(provenancePath)) {
	files.push({
		relative: "source-provenance.json",
		data: readFileSync(provenancePath),
	});
}

const entries = files
	.map((file) => ({
		name: prefix + file.relative,
		data: new Uint8Array(file.data),
	}))
	// Code-unit order, not locale collation: the same inputs must give the same
	// byte order on a Windows workstation and the Linux release runner.
	.sort((left, right) =>
		left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
	);

const outputDir = join(options.outDir, version);
mkdirSync(outputDir, { recursive: true });
const archivePath = join(outputDir, `${archiveName}.zip`);
const archive = buildZip(entries);
writeFileSync(archivePath, archive);
const sha256 = createHash("sha256").update(archive).digest("hex");

console.log(
	`Packaged ${entries.length} files (${(statSync(archivePath).size / 1024 / 1024).toFixed(1)} MiB)`,
);
console.log(`Archive: ${archivePath}`);
console.log(`sha256=${sha256}`);
