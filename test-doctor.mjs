import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect, plan } from "./src/doctor.mjs";
import { decodeFrames } from "./src/frames.mjs";
import { classifyCatalog } from "./src/catalog-fact.mjs";

const SESSION = "C:/Users/bi/.dsh/sessions/--C-Users-bi-Desktop-tempproject--/session-51a9133e-ef6c-4e40-9563-67d1e6323f21";
const CASES = [
  ["v3 original", `${SESSION}/session.v4.jsonl.zstd.bak.catalog-v3-1796103939153`, { catalogs: 15, rejected: 7, foreign: 7, wrongFix: 0 }],
  ["wrong v2+continuable", `${SESSION}/session.v4.jsonl.zstd.bak.v2bad-1796107816248`, { catalogs: 15, rejected: 7, foreign: 0, wrongFix: 7 }],
  ["already fixed (v0)", `${SESSION}/session.v4.jsonl.zstd.bak.2026-12-01T06-50-39-552Z`, { catalogs: 15, rejected: 0, foreign: 0, wrongFix: 0 }],
];

const tmp = await mkdtemp(join(tmpdir(), "bi-doctor-test-"));
let failures = 0;

function assert(cond, msg) {
  if (!cond) { failures++; console.error("  FAIL:", msg); }
  else console.log("  ok:", msg);
}

try {
  for (const [label, src, expect] of CASES) {
    console.log(`\n=== ${label} ===`);
    const dst = join(tmp, `${label.replace(/[^\w]/g, "_")}.zstd`);
    await copyFile(src, dst);

    const before = await inspect(dst, { loader: "legacy" });
    console.log("  before:", {
      frames: before.frames,
      catalogCount: before.catalogCount,
      rejectedCount: before.rejectedCount,
      foreignCount: before.foreignCount,
      wrongFixCount: before.wrongFixCount,
      headerFrameMultiline: before.headerFrameMultiline,
    });
    assert(before.catalogCount === expect.catalogs, `catalog count is ${expect.catalogs}`);
    assert(before.rejectedCount === expect.rejected, `rejected count is ${expect.rejected}`);
    assert(before.foreignCount === expect.foreign, `foreign count is ${expect.foreign}`);
    assert(before.wrongFixCount === expect.wrongFix, `wrong-fix count is ${expect.wrongFix}`);

    const result = await plan(dst, { loader: "legacy" });
    console.log("  plan changed:", result.changed);
    assert(result.changed === expect.rejected, `repairs exactly ${expect.rejected} catalog entries`);

    // Validate the repaired buffer: decode frames, check header-only first frame, all catalogs valid.
    const { frames, tornStart } = decodeFrames(result.buffer);
    assert(tornStart === undefined, "repaired buffer has no torn frame");
    const firstText = frames[0]?.text ?? "";
    assert(
      firstText.length > 0 && firstText.indexOf("\n") === firstText.length - 1,
      "repaired buffer frame 0 is exactly one header line",
    );
    const allLines = frames.flatMap((f) => f.text.split("\n")).filter((l) => l.trim());
    const catalogs = allLines
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((e) => e && e.type === "subagent/catalog");
    const invalid = catalogs.filter((e) => !classifyCatalog(e.data, "legacy").valid);
    assert(catalogs.length === expect.catalogs, `repaired buffer still has ${expect.catalogs} catalogs (no events lost)`);
    assert(invalid.length === 0, `all repaired catalogs valid for legacy loader (${invalid.length} invalid)`);
    console.log("  repaired bytes:", result.buffer.length, "frames:", frames.length);
  }
  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exitCode = failures === 0 ? 0 : 1;
} finally {
  await rm(tmp, { recursive: true, force: true });
}
