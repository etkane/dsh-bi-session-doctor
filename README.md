# dsh-bi-session-doctor

Diagnose and repair DeepSeek Harness (DSH) sessions that refuse to load because of `subagent/catalog` version mismatches.

## What it fixes

A DSH session is a sequence of checksummed Zstandard frames: frame 0 is exactly the header line, later frames hold event rows. The loader validates each `subagent/catalog` event against strict rules. A session becomes unloadable when it contains a catalog fact the running loader rejects:

- **Foreign v3 writes** — a `version: 3` catalog with a `name` field, written by a different DSH runtime, while the current loader only accepts v0–v2.
- **Wrong v2+continuable fixes** — the classic bad repair: a previous tool set `version: 2` but left `mode: "continuable"`. The loader requires `version === 2` ⟺ `mode === "external"`, so this combination is still rejected.

Neither cause is related to plugin or setting switches. Session loading reads only the session file.

## Tools

Once the bundle is installed and enabled, two tools are available:

- `session_doctor` — read-only diagnosis. Reports every `subagent/catalog` event, which ones the loader rejects, whether they are foreign v3 writes or wrong fixes, and whether the frame structure is healthy.
- `session_doctor_fix` — builds a repaired file in memory and validates it. Dry-run by default (`apply: false`); with `apply: true` it writes a `.bak.doctor-<utc>` backup first, then atomically replaces the session file. The repaired file preserves the header-only first frame and uses checksummed frames.

After a repair, **fully restart the application** (not just a browser refresh) so the gateway re-reads the file from disk.

### Parameters

| Parameter | Tool | Description |
| --- | --- | --- |
| `id` | both | Session id or unique prefix. |
| `root` | both | Session root; defaults to `$DSH_SESSION_ROOT`, `$DSH_HOME/sessions`, or `~/.dsh/sessions`. |
| `loader` | both | `legacy` (accepts catalog v0–v2) or `native` (also accepts v3). Defaults to `legacy`. |
| `apply` | fix | Write the repaired file. Default `false`. |
| `eventsPerFrame` | fix | Rows per zstd frame when re-encoding. Default 256. |

## Installed with DSH

Add this bundle from the Plugins page using the repository URL, or with the CLI:

```
dsh plugin --profile <profile> add "github:etkane/dsh-bi-session-doctor#main"
```

## Safety

- Diagnosis is read-only.
- The fix is a no-op unless you pass `apply: true`.
- Every write first copies the original to a timestamped backup next to the session file.
- The tool never invents or drops events; it only edits rejected catalog facts and re-encodes frames.

## License

MIT
