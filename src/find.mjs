import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The session root convention used by DSH and by session-surgeon. */
export function defaultSessionRoot() {
  return process.env.DSH_SESSION_ROOT
    || (process.env.DSH_HOME ? join(process.env.DSH_HOME, "sessions") : join(homedir(), ".dsh", "sessions"));
}

/**
 * Find the canonical `.zstd` log file for a session id (or unique prefix).
 * Project directories are named like `--C-Users-bi-Desktop-tempproject--`.
 * @param {string} root
 * @param {string} id
 * @returns {Promise<{file:string, dir:string, candidates:string[]}>}
 */
export async function findSessionFile(root, id) {
  const candidates = [];
  let dirs = [];
  try {
    dirs = await readdir(root, { withFileTypes: true });
  } catch {
    return { file: "", dir: "", candidates };
  }
  for (const entry of dirs) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    let children = [];
    try { children = await readdir(dir); } catch { continue; }
    if (!children.includes(id) && !children.some((c) => c.startsWith(id))) continue;
    const sessionDir = join(dir, id);
    let files = [];
    try { files = await readdir(sessionDir); } catch { continue; }
    for (const name of files) {
      if (name === "session.v4.jsonl.zstd") {
        candidates.push(join(sessionDir, name));
      }
    }
    // A prefix matched a directory whose real name is not `id`.
    if (children.some((c) => c.startsWith(id) && c !== id)) {
      for (const child of children) {
        if (!child.startsWith(id)) continue;
        const sub = join(dir, child);
        let subFiles = [];
        try { subFiles = await readdir(sub); } catch { continue; }
        if (subFiles.includes("session.v4.jsonl.zstd")) {
          candidates.push(join(sub, "session.v4.jsonl.zstd"));
        }
      }
    }
  }
  if (candidates.length === 1) {
    return { file: candidates[0], dir: dirnameOf(candidates[0]), candidates };
  }
  return { file: "", dir: "", candidates };
}

function dirnameOf(file) {
  const i = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return i < 0 ? "." : file.slice(0, i);
}

/**
 * Read a session's header line from its first frame.
 * @param {string} file
 */
export async function readHeader(file) {
  const { decodeFrames } = await import("./frames.mjs");
  const buf = await readFile(file);
  const { frames } = decodeFrames(buf);
  if (frames.length === 0) throw new Error("session has no frames");
  const first = frames[0].text;
  const nl = first.indexOf("\n");
  const line = nl < 0 ? first : first.slice(0, nl);
  return JSON.parse(line);
}
