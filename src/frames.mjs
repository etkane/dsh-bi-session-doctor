import {
  constants,
  zstdCompress,
  zstdCompressSync,
  zstdDecompressSync,
} from "node:zlib";
import { promisify } from "node:util";

/** Zstandard magic number, little-endian uint32 (`28 B5 2F FD`). */
export const ZSTD_MAGIC = 4247762216;

const zstdCompressAsync = promisify(zstdCompress);
/** The loader writes every frame with a checksum flag set. */
const CHECKSUM_OPTIONS = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };
const CHECKSUM_OPTIONS_SYNC = { params: { [constants.ZSTD_c_checksumFlag]: 1 } };

/**
 * Locate complete Zstandard frames without decompressing them.
 * Mirrors the loader's `scanZstdFrames` well enough for the doctor's needs:
 * a bad magic or reserved bit rejects; a torn tail is reported, not thrown.
 *
 * @param {Buffer} buffer
 * @returns {{frames: {start:number,end:number}[], tornStart?: number, zeroTailAt?: number}}
 */
export function scanZstdFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) return { frames, tornStart: start };
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      // A zero run after the last committed frame is a crash signature, not corruption.
      let allZero = true;
      for (let i = offset; i < buffer.length; i++) {
        if (buffer[i] !== 0) { allZero = false; break; }
      }
      if (allZero) return { frames, zeroTailAt: offset };
      throw new Error(`corrupt Zstandard session log: invalid frame magic at byte ${offset}`);
    }
    offset += 4;
    if (offset === buffer.length) return { frames, tornStart: start };
    const descriptor = buffer.readUInt8(offset++);
    if ((descriptor & 24) !== 0) {
      throw new Error(`corrupt Zstandard session log: reserved frame-header bit at byte ${offset - 1}`);
    }
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    for (;;) {
      if (buffer.length - offset < 3) return { frames, tornStart: start };
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) {
        throw new Error(`corrupt Zstandard session log: reserved block type at byte ${offset - 3}`);
      }
      offset += blockType === 1 ? 1 : blockSize;
      if (buffer.length - offset < 0) return { frames, tornStart: start };
      if (lastBlock) break;
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { frames, tornStart: start };
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return { frames };
}

/**
 * Decode every complete frame to its plaintext (UTF-8 JSONL lines).
 * @param {Buffer} buffer
 * @returns {{frames: {index:number,start:number,end:number,text:string}[], tornStart?:number, zeroTailAt?:number}}
 */
export function decodeFrames(buffer) {
  const { frames: meta, tornStart, zeroTailAt } = scanZstdFrames(buffer);
  const frames = meta.map((f, index) => ({
    index,
    start: f.start,
    end: f.end,
    text: zstdDecompressSync(buffer.subarray(f.start, f.end)).toString("utf8"),
  }));
  return { frames, tornStart, zeroTailAt };
}

/** Compress one independently decodable, checksummed Zstandard frame. */
export function compressFrame(input) {
  return zstdCompressAsync(input, CHECKSUM_OPTIONS);
}

function asBuffer(bytes) {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
}

/**
 * Re-encode a session from logical lines, preserving the loader's required
 * frame convention: frame 0 is EXACTLY the header line, every later frame is
 * a batch of event lines.
 *
 * @param {{headerLine:string, lines:string[], eventsPerFrame?:number}} opts
 * @returns {Promise<Buffer>}
 */
export async function encodeSession({ headerLine, lines, eventsPerFrame = 256 }) {
  if (!headerLine.endsWith("\n")) headerLine += "\n";
  if (!Number.isSafeInteger(eventsPerFrame) || eventsPerFrame < 1) {
    throw new RangeError("eventsPerFrame must be a positive safe integer");
  }
  const chunks = [await compressFrame(headerLine)];
  for (let i = 0; i < lines.length; i += eventsPerFrame) {
    const batch = lines.slice(i, i + eventsPerFrame);
    chunks.push(await compressFrame(batch.map((l) => l + "\n").join("")));
  }
  return Buffer.concat(chunks);
}

/** Synchronous variant used by tests that do not need async file I/O. */
export function encodeSessionSync({ headerLine, lines, eventsPerFrame = 256 }) {
  if (!headerLine.endsWith("\n")) headerLine += "\n";
  const chunks = [zstdCompressSync(Buffer.from(headerLine), CHECKSUM_OPTIONS_SYNC)];
  for (let i = 0; i < lines.length; i += eventsPerFrame) {
    const batch = lines.slice(i, i + eventsPerFrame);
    chunks.push(zstdCompressSync(Buffer.from(batch.map((l) => l + "\n").join("")), CHECKSUM_OPTIONS_SYNC));
  }
  return Buffer.concat(chunks);
}
