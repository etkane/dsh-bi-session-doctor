# dsh-bi-session-doctor

[English](README.md) · [中文](README.zh.md)

诊断并修复因 `subagent/catalog` 版本不匹配而无法加载的 DeepSeek Harness（DSH）会话。

## 修复的问题

DSH 会话是一串带校验和的 Zstandard 帧：第 0 帧只有表头行，后续帧存放事件。加载器会按严格规则校验每个 `subagent/catalog` 事件。当会话含有当前加载器不接受的版本时，就无法加载：

- **外部写入的 v3** —— 带 `name` 字段的 `version: 3` 目录事件，由别的 DSH 运行时写入；当前加载器只接受 v0–v2。
- **错误的 v2+continuable 修复** —— 常见的错误修法：把 `version` 设成 2 却保留 `mode: "continuable"`。加载器要求 `version === 2` ⟺ `mode === "external"`，因此该组合仍被拒绝。

这两种原因都与插件或设置开关无关：会话加载只读取会话文件本身。

## v3 目录来自哪里（不是插件）

`version: 3` 目录事件是 **DSH 核心包 `@deepseek-ai/dsh-subagent` 写入的**，不是任何插件。已安装运行时的源码证据：

- DSH **0.2.2-rc.5** 的 `@deepseek-ai/dsh-subagent/lib/index.js` 中 `establishCatalogChild()` 每次通过 `subagent` 工具创建本地子代理时，都会追加带 `version: 3` 和 `name` 字段的 `subagent/catalog`。
- 旧版 **0.2.2-rc.1** 的同函数追加的是 `version: 0` 且**没有** `name` 字段，其加载器 `catalogFact()` 只接受 v0–v2。
- rc.5 的加载器新增 `nativeCatalogFact()`（worker.cjs:12754）接受 v3；rc.1 的加载器拒绝它并报 `subagent/catalog requires a supported versioned catalog fact`。

因此会话在版本混用时损坏：rc.5 写入 v3 目录，随后 rc.1 加载器读取同一会话即崩。用本插件按目标加载器规则修复文件可恢复加载，但长久之计是**固定使用单一 DSH 版本**——rc.5 既写 v3 也能原生读 v3。

没有任何已安装插件会写 `subagent/catalog` 事件。扫描 profile 下所有 bundle 只发现无关的 `version: 3` 字符串（某插件自己的缓存和打包格式）。故障不是关闭插件或修改设置导致的。

## 工具

安装并启用此 bundle 后，可用两个工具：

- `session_doctor` —— 只读诊断。列出每个 `subagent/catalog` 事件、哪些被加载器拒绝、是外部 v3 写入还是错误修复，以及帧结构是否健康。
- `session_doctor_fix` —— 在内存中构造修复后的文件并校验。默认演练（`apply: false`）；传 `apply: true` 时先写 `.bak.doctor-<utc>` 备份，再原子替换会话文件。修复后的文件保留仅含表头的首帧，并使用带校验和的帧。

修复后需**完全重启应用**（不是刷新浏览器），让网关从磁盘重新读取文件。

## 网页界面

此 bundle 同时向 DSH Web 界面贡献一个「会话医生·catalog」页面。启用 bundle 并完全重启应用后，左侧边栏会出现盾牌图标。页面有两个标签：

- **选择会话** —— 扫描会话根目录下的本机会话（可自定义根目录），显示每个会话及其 generation，可进行检查（只读）、预览修复（仅在内存中，不写盘）、修复并写盘（先备份再原子替换）。
- **粘贴会话** —— 粘贴 `session.v4.jsonl.zstd` 文件的 base64（裸 base64 或 `data:...;base64,...`），检查并预览修复，然后下载修复后的文件。写盘需在第一个标签中选择本机会话。

界面所有操作与工具共用同一套诊断/修复逻辑，没有重复实现。HTTP 接口仅监听回环地址。修复后请完全重启应用。

### 参数

| 参数 | 工具 | 说明 |
| --- | --- | --- |
| `id` | 两者 | 会话 id 或唯一前缀。 |
| `root` | 两者 | 会话根目录；默认 `$DSH_SESSION_ROOT`、`$DSH_HOME/sessions` 或 `~/.dsh/sessions`。 |
| `loader` | 两者 | `legacy`（接受 v0–v2）或 `native`（也接受 v3）。默认 `legacy`。 |
| `apply` | fix | 写盘。默认 `false`。 |
| `eventsPerFrame` | fix | 重新编码时每帧行数。默认 256。 |

## 安装

在插件页面用仓库地址添加此 bundle，或用命令行：

```
dsh plugin --profile <profile> add "github:etkane/dsh-bi-session-doctor#main"
```

也可在 **插件 → 发现（Plugin Market）** 中搜索 `dsh-bi-session-doctor` 一键安装；该市场从 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 目录收录本插件，通常一天内生效。若用命令行安装，安装后请**完全重启应用**，侧边栏的「会话医生·catalog」入口才会出现。

锁定版本可把 `#main` 换成 `#v1.1.0`。也可直接使用 [v1.1.0 预构建包](https://github.com/etkane/dsh-bi-session-doctor/releases/download/v1.1.0/dsh-bi-session-doctor-1.1.0.tgz)：

```
dsh plugin --profile <profile> add https://github.com/etkane/dsh-bi-session-doctor/releases/download/v1.1.0/dsh-bi-session-doctor-1.1.0.tgz
```

## 安全

- 诊断只读。
- 除非传 `apply: true`，修复不会写盘。
- 每次写盘前先把原文件复制到带时间戳的备份。
- 工具不会凭空新增或丢弃事件，只修改被拒绝的目录事实并重新编码帧。

## 许可

MIT
