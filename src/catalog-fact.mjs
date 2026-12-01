/**
 * The exact `subagent/catalog` acceptance rules of the DSH v4 loader.
 *
 * Transcribed from `@deepseek-ai/dsh-session-persistence-jsonl/lib/worker.cjs`
 * (`catalogFact()` at :12633 and `nativeCatalogFact()` at :12754) of DSH
 * 0.2.2-rc.1 / 0.2.2-rc.5. Keeping a copy here makes the doctor independent
 * of the loader module's export surface, but the copy must stay in sync with
 * the installed DSH: `version: 3` is only a "foreign write" when the *running*
 * loader rejects it. `classify()` therefore reports facts, not just verdicts.
 */

const CATALOG_EVENT = "subagent/catalog";

/** Modes the loader accepts for legacy (v0–v2) catalog facts. */
const LEGACY_MODES = new Set(["continuable", "one-shot", "external", "unknown"]);
/** Modes the loader accepts for a native v3 fact. */
const NATIVE_MODES = new Set(["continuable", "external"]);
/** A native v3 `name` must match this, and may not be "lead". */
const NATIVE_NAME = /^[a-z][a-z0-9-]{0,31}$/u;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Classify one `subagent/catalog` data payload against a loader version.
 *
 * @param {unknown} data event.data
 * @param {"legacy"|"native"} loader  which rule set to apply
 * @returns {{version: number|undefined, mode: string|undefined, valid: boolean, reasons: string[]}}
 */
export function classifyCatalog(data, loader = "legacy") {
  const reasons = [];
  if (!isPlainObject(data)) {
    return { version: undefined, mode: undefined, valid: false, reasons: ["payload is not an object"] };
  }
  const version = data.version;
  const mode = data.mode;
  if (loader === "native") {
    if (version === 3) {
      if (typeof data.childId !== "string") reasons.push("childId is not a string");
      if (!NATIVE_MODES.has(mode)) reasons.push(`mode ${String(mode)} is not continuable/external`);
      if (typeof data.name !== "string") reasons.push("name is not a string");
      else if (!NATIVE_NAME.test(data.name)) reasons.push(`name ${JSON.stringify(data.name)} is not a valid slug`);
      else if (data.name === "lead") reasons.push("name may not be lead");
      if (mode === "continuable" && typeof data.label !== "string") reasons.push("continuable needs a string label");
      if (data.label !== undefined && typeof data.label !== "string") reasons.push("label is not a string");
      return { version, mode, valid: reasons.length === 0, reasons };
    }
    // v3 loader delegates non-v3 payloads to the legacy rule below.
  }
  if (version !== 0 && version !== 1 && version !== 2) {
    reasons.push(`version ${String(version)} is not 0/1/2${loader === "native" ? " (nor 3)" : ""}`);
  }
  if (!LEGACY_MODES.has(mode)) reasons.push(`mode ${String(mode)} is not a legacy mode`);
  // v2 is external, and only external is v2 (loader: version===2 !== mode==="external").
  if ((version === 2) !== (mode === "external")) {
    reasons.push(`version ${String(version)} and mode ${String(mode)} disagree (v2 must be external)`);
  }
  if (version === 0 && mode === "unknown") reasons.push("v0 may not have mode unknown");
  if (mode === "continuable" && typeof data.label !== "string") reasons.push("continuable needs a string label");
  if (data.label !== undefined && typeof data.label !== "string") reasons.push("label is not a string");
  // childCreatedAt, when present, must be a count (integer >= 0) in the loader.
  if (data.childCreatedAt !== undefined && (!Number.isSafeInteger(data.childCreatedAt) || data.childCreatedAt < 0)) {
    reasons.push("childCreatedAt is not a non-negative integer");
  }
  return { version, mode, valid: reasons.length === 0, reasons };
}

/**
 * Repair a foreign catalog payload for a loader that only accepts v0–v2.
 * Strategy: a foreign `version:3` with `name` is a subagent child that the
 * current loader expects as a local (v0) continuable child. v0 drops the
 * v3-only `name` field and keeps the required `label`. An `external` v3
 * child maps to v2 (the legacy external version). A non-v3 but invalid
 * payload that already pairs v2+continuable (the classic wrong fix) is
 * downgraded to v0 and its `name` dropped.
 *
 * Returns a NEW object; never mutates the input.
 *
 * @param {object} data
 * @returns {object}
 */
export function toLegacyCatalog(data) {
  const out = { ...data };
  const version = out.version;
  const mode = out.mode;
  if (version === 3) {
    if (mode === "external") {
      out.version = 2;
    } else {
      out.version = 0;
    }
    delete out.name;
  } else if (version === 2 && mode !== "external") {
    // e.g. a previous tool set v2 on a continuable child: wrong pairing.
    out.version = 0;
    delete out.name;
  }
  return out;
}

export { CATALOG_EVENT };
