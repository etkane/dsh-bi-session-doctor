import { defaultSessionRoot, findSessionFile } from "../src/find.mjs";
import { inspect, plan, applyWrite } from "../src/doctor.mjs";

export const name = "bi-session-doctor";
export const inject = ["tools"];

/**
 * The harness snapshots every tool value with walkJsonValue and rejects
 * `undefined`, non-finite numbers, -0, cycles and non-plain objects as
 * "returned invalid output: value is not lossless JSON", discarding the
 * whole report. Optional fields in the inspection result (tornStart,
 * zeroTailAt, name, reasons) can be undefined, so normalize at the boundary.
 */
export function toLosslessJson(value, seen = new WeakSet()) {
  if (value === null) return null;
  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") {
    if (!Number.isFinite(value)) return null;
    return Object.is(value, -0) ? 0 : value;
  }
  if (type !== "object") return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    return Array.from(value, (item) => {
      const normalized = toLosslessJson(item, seen);
      return normalized === undefined ? null : normalized;
    });
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const normalized = toLosslessJson(item, seen);
    if (normalized !== undefined) out[key] = normalized;
  }
  return out;
}

function renderJson(_args, value) {
  const text = JSON.stringify(value, null, 2);
  const limited = text.length > 12000 ? text.slice(0, 12000) + "\n…[truncated]" : text;
  return [{ type: "text", text: limited }];
}

const jsonOutput = { schema: { type: "json" }, render: renderJson };

/** Load `defineTool` from the running DSH, falling back to a search near the executable. */
async function loadDefineTool() {
  try {
    const mod = await import("@deepseek-ai/dsh-tools");
    if (typeof mod.defineTool === "function") return mod.defineTool;
  } catch {
    // Link installs live outside the dsh node_modules tree.
  }
  try {
    const { createRequire } = await import("node:module");
    const { dirname, join } = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    const req = createRequire(import.meta.url);
    const search = [
      process.cwd(),
      join(dirname(process.execPath), "..", "lib", "node_modules", "@deepseek-ai", "dsh"),
    ];
    const resolved = req.resolve("@deepseek-ai/dsh-tools", { paths: search });
    const mod = await import(pathToFileURL(resolved).href);
    if (typeof mod.defineTool === "function") return mod.defineTool;
  } catch {
    return null;
  }
  return null;
}

/** Resolve the canonical session file for a session id. */
async function resolveFile(root, id) {
  const { file, candidates } = await findSessionFile(root, id);
  if (file) return file;
  if (candidates.length > 1) {
    throw new Error(`session id "${id}" is ambiguous; matches: ${candidates.join(", ")}`);
  }
  throw new Error(`session "${id}" not found under ${root}`);
}

async function registerTools(ctx) {
  const defineTool = await loadDefineTool();
  if (!defineTool) {
    console.warn("[bi-session-doctor] @deepseek-ai/dsh-tools unavailable; tools not registered");
    return;
  }
  if (!ctx?.tools?.register) {
    console.warn("[bi-session-doctor] ctx.tools.register missing; tools not registered");
    return;
  }

  ctx.tools.register(defineTool({
    name: "session_doctor",
    description: "Diagnose why a DeepSeek Harness session refuses to load. Checks every subagent/catalog event against the loader's version rules, finds foreign v3 writes and wrong v2+continuable fixes, and reports whether the session file itself is loadable. Read-only.",
    parameters: {
      id: { type: "string", required: true, description: "Session id or unique prefix." },
      root: { type: "string", description: "Session root. Defaults to $DSH_SESSION_ROOT, else $DSH_HOME/sessions, else ~/.dsh/sessions." },
      loader: { type: "string", enum: ["legacy", "native"], description: "Which loader rule set to validate against. 'legacy' accepts catalog v0-v2; 'native' also accepts v3. Defaults to legacy (the current 0.2.2 loader)." },
    },
    output: jsonOutput,
    async execute(args) {
      const root = args.root || defaultSessionRoot();
      const file = await resolveFile(root, args.id);
      return toLosslessJson(await inspect(file, { loader: args.loader }));
    },
  }));

  ctx.tools.register(defineTool({
    name: "session_doctor_fix",
    description: "Repair catalog-version load failures in a DSH session. Dry-run by default: shows how many catalog events would change and validates the repaired file in memory. With apply=true, writes a .bak.doctor-<utc> backup then atomically replaces the session file. Re-encodes frames with the required header-only first frame and checksums. Requires a full application restart to reload the file.",
    parameters: {
      id: { type: "string", required: true, description: "Session id or unique prefix." },
      root: { type: "string", description: "Session root. Defaults to $DSH_SESSION_ROOT, else $DSH_HOME/sessions, else ~/.dsh/sessions." },
      loader: { type: "string", enum: ["legacy", "native"], description: "Target loader rule set. Defaults to legacy." },
      apply: { type: "boolean", description: "Write the repaired file. Default false (dry-run only)." },
      eventsPerFrame: { type: "integer", description: "Event rows per zstd frame when re-encoding. Default 256." },
    },
    output: jsonOutput,
    async execute(args) {
      const root = args.root || defaultSessionRoot();
      const file = await resolveFile(root, args.id);
      const result = await plan(file, { loader: args.loader, eventsPerFrame: args.eventsPerFrame });
      const summary = toLosslessJson({
        file,
        changed: result.changed,
        eventsPerFrame: result.eventsPerFrame,
        before: {
          catalogCount: result.before.catalogCount,
          rejectedCount: result.before.rejectedCount,
          foreignCount: result.before.foreignCount,
          wrongFixCount: result.before.wrongFixCount,
        },
        applied: false,
        backup: null,
        note: "Dry-run only; pass apply=true to write.",
      });
      if (args.apply === true) {
        summary.backup = await applyWrite(file, result.buffer);
        summary.applied = true;
        summary.note = "Repaired. Fully restart the application (not just a browser refresh) to reload the session.";
      }
      return summary;
    },
  }));
}

export function apply(ctx) {
  return registerTools(ctx);
}
