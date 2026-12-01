import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { classifyCatalog, toLegacyCatalog, CATALOG_EVENT } from "./catalog-fact.mjs";
import { decodeFrames, encodeSession, scanZstdFrames } from "./frames.mjs";

function utcStamp(date = new Date()) {
  return date.toISOString().replaceAll(/[:.]/g, "-");
}

function asLines(frames) {
  const out = [];
  for (const frame of frames) {
    const text = frame.text;
    let start = 0;
    for (;;) {
      const nl = text.indexOf("\n", start);
      if (nl < 0) {
        const last = text.slice(start);
        if (last.trim()) out.push(last);
        break;
      }
      const line = text.slice(start, nl);
      if (line.trim()) out.push(line);
      start = nl + 1;
    }
  }
  return out;
}

function parseLine(line) {
  try { return JSON.parse(line); } catch { return null; }
}

/**
 * Diagnose a decoded session buffer for the catalog-version class of load
 * failure. Every caller (tool, HTTP route, pasted content) uses this one
 * implementation; only the source of `buffer` differs.
 *
 * @param {Buffer} buffer  zstd-encoded session bytes
 * @param {{loader?: "legacy"|"native", file?: string}} opts
 */
export async function inspectBuffer(buffer, opts = {}) {
  const loader = opts.loader === "native" ? "native" : "legacy";
  const structure = scanZstdFrames(buffer);
  const { frames } = decodeFrames(buffer);
  const lines = asLines(frames);
  const events = lines.map(parseLine).filter(Boolean);
  const catalogs = events.filter((e) => e && e.type === CATALOG_EVENT);

  const entries = catalogs.map((event) => {
    const legacy = classifyCatalog(event.data, "legacy");
    const native = classifyCatalog(event.data, "native");
    const active = loader === "native" ? native : legacy;
    return {
      seq: event.seq,
      data: event.data,
      legacy,
      native,
      activeValid: active.valid,
      foreign: !legacy.valid && native.valid && Boolean(event.data && event.data.name),
      wrongFix: !legacy.valid && event.data && event.data.version === 2 && event.data.mode !== "external",
    };
  });

  const foreign = entries.filter((e) => e.foreign);
  const wrongFix = entries.filter((e) => e.wrongFix);
  const rejected = entries.filter((e) => !e.activeValid);

  // Header-frame convention: frame 0 must be exactly one header line.
  const headerFrameText = frames[0]?.text ?? "";
  const headerFrameMultiline =
    headerFrameText.length > 0 && headerFrameText.indexOf("\n") !== headerFrameText.length - 1;

  return {
    file: opts.file ?? "",
    loader,
    bytes: buffer.length,
    frames: structure.frames.length,
    torn: structure.tornStart !== undefined,
    zeroTail: structure.zeroTailAt !== undefined,
    headerFrameMultiline,
    eventCount: events.length,
    catalogCount: entries.length,
    rejectedCount: rejected.length,
    foreignCount: foreign.length,
    wrongFixCount: wrongFix.length,
    catalogs: entries.map((e) => ({
      seq: e.seq,
      version: e.data?.version,
      mode: e.data?.mode,
      name: e.data?.name ?? null,
      validForLoader: e.activeValid,
      foreign: e.foreign,
      wrongFix: e.wrongFix,
      reasons: e.activeValid ? [] : (loader === "native" ? e.native.reasons : e.legacy.reasons),
    })),
  };
}

/**
 * Diagnose a session file on disk.
 * @param {string} file  path to session.v4.jsonl.zstd
 * @param {{loader?: "legacy"|"native"}} opts
 */
export async function inspect(file, opts = {}) {
  return inspectBuffer(await readFile(file), { ...opts, file });
}

/**
 * Build a repaired file buffer in memory from decoded bytes (never writes
 * disk). This is the single repair algorithm used by the tool, the HTTP
 * route and the paste UI.
 *
 * @param {Buffer} buffer
 * @param {{loader?: "legacy"|"native", eventsPerFrame?: number, file?: string}} opts
 */
export async function planBuffer(buffer, opts = {}) {
  const loader = opts.loader === "native" ? "native" : "legacy";
  const eventsPerFrame = opts.eventsPerFrame && opts.eventsPerFrame > 0 ? opts.eventsPerFrame : 256;
  const { frames } = decodeFrames(buffer);
  const lines = asLines(frames);
  const headerLine = lines[0];
  if (!headerLine || parseLine(headerLine)?.type !== undefined) {
    // The first line is the header record (no `type` field); keep it verbatim.
  }
  let changed = 0;
  const repaired = lines.map((line, index) => {
    if (index === 0) return line; // header line is untouched
    const event = parseLine(line);
    if (!event || event.type !== CATALOG_EVENT) return line;
    const active = classifyCatalog(event.data, loader);
    if (active.valid) return line;
    const fixed = toLegacyCatalog(event.data);
    const after = classifyCatalog(fixed, loader);
    if (!after.valid) return line; // cannot safely repair; leave for manual review
    changed++;
    return JSON.stringify({ ...event, data: fixed });
  });
  const output = await encodeSession({ headerLine, lines: repaired.slice(1), eventsPerFrame });
  return {
    buffer: output,
    changed,
    eventsPerFrame,
    before: await inspectBuffer(buffer, { loader, file: opts.file }),
  };
}

/**
 * Build a repaired file buffer from a session file on disk.
 * @param {string} file
 * @param {{loader?: "legacy"|"native", eventsPerFrame?: number}} opts
 */
export async function plan(file, opts = {}) {
  return planBuffer(await readFile(file), { ...opts, file });
}

/**
 * Write a backup of `file`, then atomically replace it with `buffer`.
 * Returns the backup path. Never overwrites an existing backup.
 *
 * @param {string} file
 * @param {Buffer} buffer
 * @param {{backupSuffix?: string}} opts
 */
export async function applyWrite(file, buffer, opts = {}) {
  const { copyFile, open, rename, writeFile } = await import("node:fs/promises");
  let suffix = opts.backupSuffix || `bak.doctor-${utcStamp()}`;
  let backup = `${file}.${suffix}`;
  try {
    const handle = await open(backup, "wx");
    await handle.close();
  } catch {
    backup = `${file}.${suffix}.${randomBytes(3).toString("hex")}`;
  }
  await copyFile(file, backup);
  const tmp = `${file}.doctor.tmp`;
  await writeFile(tmp, buffer);
  await rename(tmp, file);
  return backup;
}
