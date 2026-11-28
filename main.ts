// Melody in Frame — entry publisher.
//
// The finished artwork (entry.png, 1024x1024) ships in this repo next to
// this file. This script verifies the bundled image end to end and then
// places an exact copy at $MAKEFUN_OUTPUT_DIR/entry.png ("/output" when
// the variable is unset). The result is byte-for-byte identical on every
// run: nothing below reads the clock, rolls dice, or touches the network.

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

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SIZE_LIMIT = 1024 * 1024; // the bounty caps the entry at 1 MiB
const WANTED_WIDTH = 1024;
const WANTED_HEIGHT = 1024;

function die(reason: string): never {
  console.error(`error: ${reason}`);
  process.exit(1);
}

function digestHex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

interface PngSize {
  width: number;
  height: number;
}

// Read the PNG chunk by chunk: confirm the signature, the size limit, the
// IHDR dimensions, every chunk's CRC, and that IEND is the final chunk
// with nothing trailing after it.
function checkPng(bytes: Buffer): PngSize {
  if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
    die("bundled entry.png is missing the PNG signature");
  }
  if (bytes.length > SIZE_LIMIT) {
    die(`bundled entry.png is ${bytes.length} bytes, over the 1 MiB limit`);
  }

  let cursor = 8;
  let seenIhdr = false;
  let seenIdat = false;
  let seenIend = false;
  let size: PngSize | null = null;

  while (cursor + 8 <= bytes.length) {
    const chunkLen = bytes.readUInt32BE(cursor);
    const chunkType = bytes.toString("latin1", cursor + 4, cursor + 8);
    const dataStart = cursor + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > bytes.length) {
      die(`PNG chunk ${chunkType} overruns the end of the file`);
    }
    const expectedCrc = bytes.readUInt32BE(dataEnd);
    const computedCrc = crc32(
      Buffer.concat([
        bytes.subarray(cursor + 4, cursor + 8),
        bytes.subarray(dataStart, dataEnd),
      ]),
    );
    if (expectedCrc !== computedCrc) {
      die(`PNG chunk ${chunkType} has a bad CRC`);
    }

    if (!seenIhdr && chunkType !== "IHDR") {
      die("the first PNG chunk is not IHDR");
    }
    if (chunkType === "IHDR") {
      if (chunkLen !== 13) die("IHDR chunk has the wrong length");
      seenIhdr = true;
      // The renderer writes 8-bit RGB(A); refuse anything else so a
      // corrupted or oddly-encoded file can never slip through.
      const bitDepth = bytes[dataStart + 8];
      const colorType = bytes[dataStart + 9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
        die(
          `entry.png has bit depth ${bitDepth} / color type ${colorType}, ` +
            "expected 8-bit RGB(A)",
        );
      }
      size = {
        width: bytes.readUInt32BE(dataStart),
        height: bytes.readUInt32BE(dataStart + 4),
      };
    }
    if (chunkType === "IDAT") seenIdat = true;
    if (chunkType === "IEND") {
      if (chunkLen !== 0) die("IEND chunk is not empty");
      seenIend = true;
      if (dataEnd + 4 !== bytes.length) {
        die("trailing bytes after the IEND chunk");
      }
      break;
    }
    cursor = dataEnd + 4;
  }

  if (!seenIhdr || size === null) die("no IHDR chunk found in entry.png");
  if (!seenIdat) die("no IDAT chunk found in entry.png");
  if (!seenIend) die("no IEND chunk found in entry.png");
  if (size.width !== WANTED_WIDTH || size.height !== WANTED_HEIGHT) {
    die(
      `entry.png is ${size.width}x${size.height}, ` +
        `expected ${WANTED_WIDTH}x${WANTED_HEIGHT}`,
    );
  }
  return size;
}

// Remove everything inside a directory while leaving the directory itself
// in place. The judging sandbox bind-mounts an empty directory at
// /output, so deleting the directory itself would break the mount;
// emptying it is always safe.
function clearContents(dir: string): void {
  for (const name of readdirSync(dir)) {
    rmSync(join(dir, name), { recursive: true, force: true });
  }
}

function run(): void {
  const repoDir = dirname(fileURLToPath(import.meta.url));
  const bundledPath = join(repoDir, "entry.png");
  if (!existsSync(bundledPath)) die("entry.png is missing from the repo");

  const image = readFileSync(bundledPath);
  const size = checkPng(image);
  console.log(
    `bundled entry.png OK: ${size.width}x${size.height}, ` +
      `${image.length} bytes, sha256 ${digestHex(image)}`,
  );

  const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");
  if (existsSync(outDir)) {
    if (!statSync(outDir).isDirectory()) {
      die(`${outDir} exists but is not a directory`);
    }
  } else {
    mkdirSync(outDir, { recursive: true });
  }
  clearContents(outDir);

  const targetPath = join(outDir, "entry.png");
  writeFileSync(targetPath, image);

  // Read the written file back and prove it is the same bytes.
  const copy = readFileSync(targetPath);
  if (!copy.equals(image)) {
    die("written entry.png differs from the bundled bytes");
  }
  console.log(
    `wrote ${targetPath} (${copy.length} bytes, sha256 ${digestHex(copy)})`,
  );
  console.log("done.");
}

run();
