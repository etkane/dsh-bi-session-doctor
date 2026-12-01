import { readFile } from "node:fs/promises";
import { makeRoutes, API_PREFIX } from "./plugin/routes.mjs";
import { toLosslessJson } from "./plugin/index.mjs";

const SESSION = "C:/Users/bi/.dsh/sessions/--C-Users-bi-Desktop-tempproject--/session-51a9133e-ef6c-4e40-9563-67d1e6323f21";
const ROOT = "C:/Users/bi/.dsh/sessions";
const V3 = `${SESSION}/session.v4.jsonl.zstd.bak.catalog-v3-1796103939153`;

let failures = 0;
function assert(cond, msg) {
  if (!cond) { failures++; console.error("  FAIL:", msg); }
  else console.log("  ok:", msg);
}

/** Minimal http-like req/res pair that captures JSON and status. */
function call(route, { method = "GET", url = "/", body, headers = {} } = {}) {
  const req = {
    method,
    url,
    headers,
    socket: { remoteAddress: "127.0.0.1" },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    },
  };
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(text) {
        let body = {};
        if (text) { try { body = JSON.parse(text); } catch { body = { raw: text }; } }
        resolve({ status: this.statusCode, body, headers: this.headers, raw: text });
      },
    };
    Promise.resolve(route.handler(req, res)).catch(reject);
  });
}

const routes = Object.fromEntries(makeRoutes().map((r) => [r.path, r]));

console.log("=== route: scan ===");
const scan = await call(routes[`${API_PREFIX}/scan`], { url: `${API_PREFIX}/scan?root=${encodeURIComponent(ROOT)}` });
assert(scan.status === 200, "scan returns 200");
assert(Array.isArray(scan.body.sessions) && scan.body.sessions.length > 0, "scan lists sessions");
assert(scan.body.sessions.some((s) => s.id.includes("51a9133e")), "scan includes the target session id");
console.log("  sessions:", scan.body.count);

console.log("=== route: inspect (disk) ===");
const target = scan.body.sessions.find((s) => s.id.includes("51a9133e"));
const insp = await call(routes[`${API_PREFIX}/inspect`], {
  url: `${API_PREFIX}/inspect?root=${encodeURIComponent(ROOT)}&id=${encodeURIComponent(target.id)}`,
});
assert(insp.status === 200, "inspect returns 200");
assert(typeof insp.body.catalogCount === "number", "inspect returns catalogCount");
assert(toLosslessJson(insp.body) !== undefined, "inspect result is lossless JSON");
console.log("  catalogCount:", insp.body.catalogCount, "rejected:", insp.body.rejectedCount);

console.log("=== route: repair preview (paste, v3 backup) ===");
const v3bytes = await readFile(V3);
const pasted = await call(routes[`${API_PREFIX}/repair`], {
  method: "POST",
  url: `${API_PREFIX}/repair`,
  body: { source: "paste", content: v3bytes.toString("base64"), apply: false },
});
assert(pasted.status === 200, "paste repair returns 200");
assert(pasted.body.source === "paste", "source is paste");
assert(pasted.body.applied === false, "paste preview never applies");
assert(typeof pasted.body.changed === "number", "paste returns changed count");
assert(typeof pasted.body.repairedBase64 === "string" && pasted.body.repairedBase64.length > 0, "paste returns repairedBase64");
const repairedBuf = Buffer.from(pasted.body.repairedBase64, "base64");
assert(repairedBuf.length > 0, "repairedBase64 decodes to bytes");
console.log("  changed:", pasted.body.changed, "repaired bytes:", repairedBuf.length);

console.log("=== route: repair apply without file (must refuse) ===");
const badApply = await call(routes[`${API_PREFIX}/repair`], {
  method: "POST",
  url: `${API_PREFIX}/repair`,
  body: { source: "paste", content: v3bytes.toString("base64"), apply: true },
});
assert(badApply.status === 400, "paste+apply is refused with 400");
assert(/disk/.test(badApply.body.error || ""), "refusal explains disk-only apply");

console.log("=== route: ui.css ===");
const css = await call(routes[`${API_PREFIX}/ui.css`], { url: `${API_PREFIX}/ui.css` });
assert(css.status === 200, "ui.css returns 200");
assert(typeof css.raw === "string" && css.raw.includes(".bd-page"), "ui.css returns stylesheet text");

console.log(failures === 0 ? "\nALL ROUTE TESTS PASSED" : `\n${failures} ROUTE TEST(S) FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
