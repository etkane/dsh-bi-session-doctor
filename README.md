# dsh-bi-session-doctor

[English](README.md) · [中文](README.zh.md)

> **中文说明**：本插件诊断并修复因 `subagent/catalog` 版本不匹配而无法加载的 DeepSeek Harness（DSH）会话。安装启用后在左侧边栏出现「会话医生·catalog」入口，可选择本机会话或粘贴会话文件 base64 进行检查、预览修复与下载；写盘前先备份，修复后需完全重启应用。完整中文文档见 [README.zh.md](README.zh.md)。v3 目录由 DSH 核心 `dsh-subagent` 写入，与插件无关。

Diagnose and repair DeepSeek Harness (DSH) sessions that refuse to load because of `subagent/catalog` version mismatches.

## What it fixes

A DSH session is a sequence of checksummed Zstandard frames: frame 0 is exactly the header line, later frames hold event rows. The loader validates each `subagent/catalog` event against strict rules. A session becomes unloadable when it contains a catalog fact the running loader rejects:

- **Foreign v3 writes** — a `version: 3` catalog with a `name` field, written by a different DSH runtime, while the current loader only accepts v0–v2.
- **Wrong v2+continuable fixes** — the classic bad repair: a previous tool set `version: 2` but left `mode: "continuable"`. The loader requires `version === 2` ⟺ `mode === "external"`, so this combination is still rejected.

Neither cause is related to plugin or setting switches. Session loading reads only the session file.

## Where v3 catalogs come from (not a plugin)

The `version: 3` catalog fact is written by the **DSH core `@deepseek-ai/dsh-subagent` package**, not by any plugin. Source evidence from the installed runtimes:

- DSH **0.2.2-rc.5** `@deepseek-ai/dsh-subagent/lib/index.js` → `establishCatalogChild()` appends `subagent/catalog` with `version: 3` plus a `name` field, every time the `subagent` tool creates a local child.
- DSH **0.2.2-rc.1** (older) `establishCatalogChild()` appends `version: 0` **without** a `name` field, and its loader's `catalogFact()` accepts only v0–v2.
- rc.5's loader adds `nativeCatalogFact()` (`worker.cjs:12754`) which accepts v3; rc.1's loader rejects it with `subagent/catalog requires a supported versioned catalog fact`.

A session therefore breaks when versions are mixed: rc.5 writes a v3 catalog, then an rc.1 loader reads the same session. Fixing the file to the target loader's rules (via this plugin) restores loadability, but the durable fix is to **stay on a single DSH version** — rc.5 both writes and accepts v3 natively.

No installed plugin writes `subagent/catalog` events. A scan of all profile bundles found only unrelated `version: 3` strings (a plugin's own cache and pack formats). The failure is not caused by disabling a plugin or changing a setting.

## Tools

Once the bundle is installed and enabled, two tools are available:

- `session_doctor` — read-only diagnosis. Reports every `subagent/catalog` event, which ones the loader rejects, whether they are foreign v3 writes or wrong fixes, and whether the frame structure is healthy.
- `session_doctor_fix` — builds a repaired file in memory and validates it. Dry-run by default (`apply: false`); with `apply: true` it writes a `.bak.doctor-<utc>` backup first, then atomically replaces the session file. The repaired file preserves the header-only first frame and uses checksummed frames.

After a repair, **fully restart the application** (not just a browser refresh) so the gateway re-reads the file from disk.

## Web UI

The bundle also contributes a **Session doctor (catalog)** page to the DSH Web GUI. Enable the bundle and fully restart the application; a shield icon appears in the left sidebar. The page has two tabs:

- **Pick session** — scans local sessions under the session root (optionally a custom root), shows each session with its generation, and lets you Inspect (read-only), Preview repair (in-memory, writes nothing), or Repair & write (backs up first, then atomically replaces the file).
- **Paste session** — paste the base64 of a `session.v4.jsonl.zstd` file (raw or `data:...;base64,...`) to Inspect and Preview a repair, then download the repaired file. Writing to disk requires picking a local session in the first tab.

All UI actions call the same doctor/plan logic as the tools; there is no separate implementation. The HTTP endpoints are loopback-only. After a repair, fully restart the application.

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

To pin a version, use `#v1.1.0` instead of `#main`, or install the [prebuilt v1.1.0 tarball](https://github.com/etkane/dsh-bi-session-doctor/releases/download/v1.1.0/dsh-bi-session-doctor-1.1.0.tgz):

```
dsh plugin --profile <profile> add https://github.com/etkane/dsh-bi-session-doctor/releases/download/v1.1.0/dsh-bi-session-doctor-1.1.0.tgz
```

## Safety

- Diagnosis is read-only.
- The fix is a no-op unless you pass `apply: true`.
- Every write first copies the original to a timestamped backup next to the session file.
- The tool never invents or drops events; it only edits rejected catalog facts and re-encodes frames.

## License

MIT
