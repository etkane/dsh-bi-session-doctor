import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { defaultSessionRoot, findSessionFile, listSessions } from "../src/find.mjs";
import { inspectBuffer, planBuffer, applyWrite } from "../src/doctor.mjs";

export const API_PREFIX = "/api/bi-session-doctor";

function writeJson(res, status, body) {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(text);
}

function isLoopback(req) {
  const raw = req.socket?.remoteAddress ?? "";
  return raw === "127.0.0.1" || raw === "::1" || raw === "::ffff:127.0.0.1";
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function queryOf(req) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  return url.searchParams;
}

/** Accept a user-typed root: trim, drop quotes, expand a leading `~`. */
function normalizeRoot(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim().replace(/^['"]|['"]$/g, "");
  if (raw === "") return "";
  if (raw === "~") return resolve(homedir());
  if (raw.startsWith("~/")) return resolve(homedir(), raw.slice(2));
  return resolve(raw);
}

const rootFrom = (value) => normalizeRoot(value) || defaultSessionRoot();

/**
 * Decode the `content` field of a paste request. Accepts either raw base64
 * (standard or URL-safe) or a data URL (`data:application/octet-stream;base64,...`).
 * @returns {Buffer}
 */
function decodePasted(content) {
  if (typeof content !== "string" || !content.trim()) {
    throw Object.assign(new Error("content required"), { code: "bad-request" });
  }
  let data = content.trim();
  const comma = data.indexOf(",");
  if (data.startsWith("data:") && comma >= 0) data = data.slice(comma + 1);
  const buf = Buffer.from(data.replace(/[\r\n\s]/g, ""), "base64");
  if (buf.length === 0) throw Object.assign(new Error("content is not valid base64"), { code: "bad-request" });
  return buf;
}

function wrap(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      const code = error && typeof error === "object" ? error.code : undefined;
      const status = code === "not-found" || code === "bad-request" ? 400 : code === "ambiguous" ? 409 : 500;
      writeJson(res, status, { error: error instanceof Error ? error.message : String(error) });
    }
  };
}

async function resolveFile(root, id) {
  if (typeof id !== "string" || !id) {
    throw Object.assign(new Error("id required"), { code: "bad-request" });
  }
  const hit = await findSessionFile(root, id);
  if (!hit.file) {
    const n = hit.candidates.length;
    throw Object.assign(
      new Error(n > 1 ? `ambiguous session id: ${id} (${n} matches)` : `session not found: ${id}`),
      { code: n > 1 ? "ambiguous" : "not-found" },
    );
  }
  return hit.file;
}

export function makeRoutes() {
  return [
    {
      kind: "exact",
      path: `${API_PREFIX}/scan`,
      handler: wrap(async (req, res) => {
        if (!isLoopback(req)) return writeJson(res, 403, { error: "loopback-only" });
        if (req.method !== "GET") return writeJson(res, 405, { error: "GET only" });
        writeJson(res, 200, await listSessions(rootFrom(queryOf(req).get("root"))));
      }),
    },
    {
      kind: "exact",
      path: `${API_PREFIX}/inspect`,
      handler: wrap(async (req, res) => {
        if (!isLoopback(req)) return writeJson(res, 403, { error: "loopback-only" });
        if (req.method !== "GET") return writeJson(res, 405, { error: "GET only" });
        const q = queryOf(req);
        const file = await resolveFile(rootFrom(q.get("root")), q.get("id"));
        writeJson(res, 200, await inspectBuffer(await readFile(file), {
          loader: q.get("loader") === "native" ? "native" : "legacy",
          file,
        }));
      }),
    },
    {
      kind: "exact",
      path: `${API_PREFIX}/repair`,
      handler: wrap(async (req, res) => {
        if (!isLoopback(req)) return writeJson(res, 403, { error: "loopback-only" });
        if (req.method !== "POST") return writeJson(res, 405, { error: "POST only" });
        const body = await readJson(req);
        const apply = body.apply === true;
        const opts = {
          loader: body.loader === "native" ? "native" : "legacy",
          eventsPerFrame: body.eventsPerFrame,
        };
        let file = "";
        let buffer;
        if (body.source === "paste") {
          buffer = decodePasted(body.content);
          opts.file = "pasted-session";
        } else {
          file = await resolveFile(rootFrom(body.root), body.id);
          opts.file = file;
          buffer = await readFile(file);
        }
        const result = await planBuffer(buffer, opts);
        let backup = null;
        if (apply) {
          if (!file) {
            throw Object.assign(new Error("apply is only supported for a session chosen from disk; export the pasted result to a file and apply there"), { code: "bad-request" });
          }
          backup = await applyWrite(file, result.buffer);
        }
        const summary = {
          file: file || "pasted-session",
          source: body.source === "paste" ? "paste" : "disk",
          changed: result.changed,
          eventsPerFrame: result.eventsPerFrame,
          before: result.before,
          applied: apply,
          backup,
          note: apply
            ? "Repaired. Fully restart the application (not just a browser refresh) to reload the session."
            : "Dry-run only. Nothing was written to disk.",
        };
        if (!apply && body.source === "paste") summary.repairedBase64 = result.buffer.toString("base64");
        writeJson(res, 200, summary);
      }),
    },
    {
      kind: "exact",
      path: `${API_PREFIX}/ui.css`,
      handler: wrap(async (req, res) => {
        if (!isLoopback(req)) return writeJson(res, 403, { error: "loopback-only" });
        if (req.method !== "GET") return writeJson(res, 405, { error: "GET only" });
        const css = [
          ".bd-page{font:13px/1.5 var(--dsw-alias-font-family, inherit);color:var(--dsw-alias-label-primary, inherit);padding:16px;max-width:960px}",
          ".bd-page h2{margin:0 0 4px;font-size:16px}",
          ".bd-page p{margin:4px 0;color:var(--dsw-alias-label-secondary, inherit)}",
          ".bd-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}",
          ".bd-page select,.bd-page textarea,.bd-page button,.bd-page input{font:inherit;padding:6px 8px;border-radius:var(--dsw-radius-md, 6px);border:1px solid var(--dsw-alias-border-l3, #555);background:var(--dsw-alias-bg-base, transparent);color:inherit}",
          ".bd-page select{min-width:280px}",
          ".bd-page textarea{width:100%;min-height:90px;resize:vertical;font-family:monospace}",
          ".bd-page button{cursor:pointer}",
          ".bd-page button:disabled{opacity:0.55;cursor:not-allowed}",
          ".bd-list{list-style:none;margin:8px 0;padding:0;max-height:280px;overflow:auto;border:1px solid var(--dsw-alias-border-l3, #444);border-radius:var(--dsw-radius-md, 6px)}",
          ".bd-list li{padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l3, #333);cursor:pointer;display:flex;justify-content:space-between;gap:8px}",
          ".bd-list li:hover{background:var(--dsw-alias-fill-hover, rgba(127,127,127,0.12))}",
          ".bd-list li[data-selected]{background:var(--dsw-alias-fill-selected, rgba(127,127,127,0.2));font-weight:600}",
          ".bd-list .bd-bad{color:var(--dsw-alias-label-danger, #f88)}",
          ".bd-page pre{white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-sunken, rgba(0,0,0,0.08));padding:10px;border-radius:var(--dsw-radius-md, 6px);max-height:380px;overflow:auto}",
          ".bd-tabs{display:flex;gap:8px;margin:12px 0 4px}",
          ".bd-toast{position:fixed;z-index:90;right:16px;bottom:16px;max-width:360px;padding:8px 12px;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-elevated,#222);color:var(--dsw-alias-label-primary,#fff);font-size:13px;box-shadow:0 2px 10px rgba(0,0,0,0.25)}",
        ].join("\n");
        res.statusCode = 200;
        res.setHeader("content-type", "text/css; charset=utf-8");
        res.end(css);
      }),
    },
  ];
}
