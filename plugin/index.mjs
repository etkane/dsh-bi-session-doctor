import { defaultSessionRoot, findSessionFile } from "../src/find.mjs";
import { inspect, inspectBuffer, plan, planBuffer, applyWrite } from "../src/doctor.mjs";
import { makeRoutes } from "./routes.mjs";

export const name = "bi-session-doctor";
export const inject = ["tools", "webServer"];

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
      pathToFileURL(join(dirname(process.execPath), "..", "lib", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-tools", "lib", "index.js")).href,
      pathToFileURL(join(process.cwd(), "node_modules", "@deepseek-ai", "dsh-tools", "lib", "index.js")).href,
    ];
    for (const url of search) {
      try {
        const mod = await import(url);
        if (typeof mod.defineTool === "function") return mod.defineTool;
      } catch { /* keep looking */ }
    }
  } catch { /* give up and report below */ }
  throw new Error("cannot resolve @deepseek-ai/dsh-tools defineTool");
}

async function resolveFile(root, id) {
  const hit = await findSessionFile(root, id);
  if (!hit.file) {
    const n = hit.candidates.length;
    throw new Error(n > 1 ? `ambiguous session id ${id} (${n} matches)` : `session not found: ${id}`);
  }
  return hit.file;
}

function decodePasted(content) {
  let data = String(content ?? "").trim();
  const comma = data.indexOf(",");
  if (data.startsWith("data:") && comma >= 0) data = data.slice(comma + 1);
  const buf = Buffer.from(data.replace(/[\r\n\s]/g, ""), "base64");
  if (buf.length === 0) throw new Error("content is not valid base64");
  return buf;
}

async function registerTools(ctx) {
  if (typeof ctx?.tools?.register !== "function") {
    console.warn("[dsh-bi-session-doctor] ctx.tools.register missing, skip tool registration");
    return;
  }
  const defineTool = await loadDefineTool();

  ctx.tools.register(defineTool({
    name: "session_doctor",
    description:
      "Read-only diagnosis of a session that fails to load: classify every subagent/catalog event against legacy and native loader rules, flag foreign v3 writes and wrong v2+continuable fixes, check frame/header health. Does not modify the file.",
    parameters: {
      id: { type: "string", required: true, description: "Session id or unique prefix." },
      root: { type: "string", description: "Session root. Defaults to $DSH_SESSION_ROOT, else $DSH_HOME/sessions, else ~/.dsh/sessions." },
    },
    output: jsonOutput,
    async execute(args) {
      const file = await resolveFile(args.root || defaultSessionRoot(), args.id);
      return toLosslessJson(await inspect(file, { loader: args.loader }));
    },
  }));

  ctx.tools.register(defineTool({
    name: "session_doctor_fix",
    description:
      "Plan or apply a repair for a catalog-version session load failure. Default is dry-run; apply=true writes with a .bak backup. Set source=paste with base64 content to inspect or preview a pasted session (apply is disk-only).",
    parameters: {
      id: { type: "string", description: "Session id or unique prefix (disk source)." },
      root: { type: "string", description: "Session root." },
      source: { type: "string", description: "disk (default) or paste." },
      content: { type: "string", description: "base64 session bytes when source=paste." },
      loader: { type: "string", description: "legacy (default) or native." },
      apply: { type: "boolean", description: "Write the repaired file. Default false." },
      eventsPerFrame: { type: "number", description: "Events per zstd frame on rewrite (default 256)." },
    },
    output: jsonOutput,
    async execute(args) {
      let result;
      if (args.source === "paste") {
        result = await planBuffer(decodePasted(args.content), { loader: args.loader, eventsPerFrame: args.eventsPerFrame, file: "pasted-session" });
      } else {
        if (!args.id) throw new Error("id required for disk source");
        const file = await resolveFile(args.root || defaultSessionRoot(), args.id);
        result = await plan(file, { loader: args.loader, eventsPerFrame: args.eventsPerFrame });
      }
      const summary = {
        file: result.before.file || "pasted-session",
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
      };
      if (args.apply === true) {
        if (args.source === "paste" || !result.before.file) {
          throw new Error("apply is only supported for a session chosen from disk");
        }
        summary.backup = await applyWrite(result.before.file, result.buffer);
        summary.applied = true;
        summary.note = "Repaired. Fully restart the application (not just a browser refresh) to reload the session.";
      }
      return toLosslessJson(summary);
    },
  }));
}

function registerRoutes(ctx) {
  if (typeof ctx?.webServer?.register !== "function") return;
  const routes = makeRoutes();
  const run = () => {
    const disposers = routes.map((route) => ctx.webServer.register(route));
    return () => { for (const dispose of disposers) if (typeof dispose === "function") dispose(); };
  };
  if (typeof ctx.effect === "function") ctx.effect(run, "bi-session-doctor: routes");
  else run();
}

export function apply(ctx) {
  registerRoutes(ctx);
  return registerTools(ctx);
}
