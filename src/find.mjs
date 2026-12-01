import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** The session root convention used by DSH and by session-surgeon. */
export function defaultSessionRoot() {
  return process.env.DSH_SESSION_ROOT
    || (process.env.DSH_HOME ? join(process.env.DSH_HOME, "sessions") : join(homedir(), ".dsh", "sessions"));
}

function dirnameOf(file) {
  const i = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return i < 0 ? "." : file.slice(0, i);
}

async function exists(path) {
  try { await readFile(path); return true; } catch { return false; }
}

const GENERATION_RE = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/;

function parseGeneration(name) {
  const m = GENERATION_RE.exec(name);
  if (!m) return null;
  return { version: m[1] ? Number(m[1]) : 0, compressed: name.endsWith(".zstd") };
}

/**
 * List every session file under `root`, with a short human label. Used by the
 * UI picker so it can offer a real list instead of asking the user to type an
 * id from memory.
 *
 * @param {string} root  session root (defaults to defaultSessionRoot when empty)
 * @returns {Promise<{root:string, count:number, sessions:Array<{id:string, project:string, dir:string, file:string, generation:number, label:string}>}>}
 */
export async function listSessions(rootArg) {
  const root = resolve(rootArg || defaultSessionRoot());
  const out = [];
  let projects = [];
  try {
    projects = await readdir(root, { withFileTypes: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { root, count: 0, sessions: [], error: `cannot read session root ${root}: ${message}` };
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const projectDir = join(root, project.name);
    let children = [];
    try { children = await readdir(projectDir, { withFileTypes: true }); } catch { continue; }
    for (const session of children) {
      if (!session.isDirectory()) continue;
      const dir = join(projectDir, session.name);
      let names = [];
      try { names = await readdir(dir); } catch { continue; }
      const gens = [];
      for (const name of names) {
        const parsed = parseGeneration(name);
        if (parsed && await exists(join(dir, name))) gens.push({ ...parsed, name });
      }
      if (gens.length === 0) continue;
      gens.sort((a, b) => b.version - a.version);
      const best = gens[0];
      out.push({
        id: session.name,
        project: project.name,
        dir,
        file: join(dir, best.name),
        generation: best.version,
        label: session.name.startsWith("session-") ? session.name.slice(8) : session.name,
      });
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return { root, count: out.length, sessions: out };
}

/**
 * Find the canonical session file for an id or unique prefix. Kept for the
 * agent tools (which accept an id) and as the resolver behind the routes.
 *
 * @param {string} root
 * @param {string} id
 */
export async function findSessionFile(root, id) {
  const { sessions } = await listSessions(root);
  const matches = sessions.filter((s) => s.id === id || s.id.startsWith(id));
  if (matches.length === 1) {
    const hit = matches[0];
    return { file: hit.file, dir: hit.dir, candidates: [hit.file] };
  }
  return {
    file: "",
    dir: "",
    candidates: matches.map((s) => s.file),
  };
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
