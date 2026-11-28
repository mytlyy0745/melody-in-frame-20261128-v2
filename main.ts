// Melody in Frame — deterministic entry publisher.
//
// The artwork (entry.png, 1024x1024) is bundled in this repo next to this
// file. Running this script checks the bundled image thoroughly and then
// places an exact copy of it at $MAKEFUN_OUTPUT_DIR/entry.png
// (default /output). The copy is byte-for-byte identical on every run:
// nothing here depends on time, randomness, or the network.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const MAX_BYTES = 1024 * 1024; // 1 MiB
const EXPECTED_WIDTH = 1024;
const EXPECTED_HEIGHT = 1024;

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

// Walk the PNG chunk list, checking each chunk's CRC and remembering the
// image size from IHDR. Returns the IHDR dimensions.
function inspectPng(data: Buffer): { width: number; height: number } {
  if (data.length < 8 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    fail("bundled entry.png does not start with the PNG signature");
  }
  if (data.length > MAX_BYTES) {
    fail(`bundled entry.png is ${data.length} bytes, over the 1 MiB limit`);
  }

  let offset = 8;
  let first = true;
  let dimensions: { width: number; height: number } | null = null;
  let sawIdat = false;
  let sawIend = false;

  while (offset + 8 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + length;
    if (bodyEnd + 4 > data.length) {
      fail(`PNG chunk ${type} runs past the end of the file`);
    }
    const storedCrc = data.readUInt32BE(bodyEnd);
    const actualCrc = crc32(
      Buffer.concat([data.subarray(offset + 4, offset + 8), data.subarray(bodyStart, bodyEnd)]),
    );
    if (storedCrc !== actualCrc) {
      fail(`PNG chunk ${type} fails its CRC check`);
    }
    if (first && type !== "IHDR") {
      fail("the first PNG chunk is not IHDR");
    }
    first = false;
    if (type === "IHDR") {
      if (length !== 13) fail("IHDR chunk has an unexpected length");
      dimensions = {
        width: data.readUInt32BE(bodyStart),
        height: data.readUInt32BE(bodyStart + 4),
      };
    }
    if (type === "IDAT") sawIdat = true;
    if (type === "IEND") {
      if (length !== 0) fail("IEND chunk must be empty");
      sawIend = true;
      if (bodyEnd + 4 !== data.length) {
        fail("bytes found after the IEND chunk");
      }
      break;
    }
    offset = bodyEnd + 4;
  }

  if (!dimensions) fail("no IHDR chunk found in entry.png");
  if (!sawIdat) fail("no IDAT chunk found in entry.png");
  if (!sawIend) fail("no IEND chunk found in entry.png");
  if (
    dimensions.width !== EXPECTED_WIDTH ||
    dimensions.height !== EXPECTED_HEIGHT
  ) {
    fail(
      `entry.png is ${dimensions.width}x${dimensions.height}, expected ` +
        `${EXPECTED_WIDTH}x${EXPECTED_HEIGHT}`,
    );
  }
  return dimensions;
}

// Empty a directory's contents without removing the directory itself.
// (The judging sandbox bind-mounts an empty directory at /output, so
// deleting it would fail; clearing only what is inside is always safe.)
function emptyDirContents(dir: string): void {
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = join(here, "entry.png");
  if (!existsSync(sourcePath)) fail("entry.png is missing from the repo");

  const image = readFileSync(sourcePath);
  const { width, height } = inspectPng(image);
  console.log(
    `bundled entry.png OK: ${width}x${height}, ${image.length} bytes, ` +
      `sha256 ${sha256Hex(image)}`,
  );

  const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
  if (existsSync(outDir)) {
    if (!statSync(outDir).isDirectory()) {
      fail(`${outDir} exists but is not a directory`);
    }
  } else {
    mkdirSync(outDir, { recursive: true });
  }
  emptyDirContents(outDir);

  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, image);

  // Read the copy back and confirm it matches the bundled bytes exactly.
  const written = readFileSync(outPath);
  if (!written.equals(image)) {
    fail("written entry.png does not match the bundled bytes");
  }
  console.log(
    `wrote ${outPath} (${written.length} bytes, sha256 ${sha256Hex(written)})`,
  );
  console.log("done.");
}

main();
