# dsh-bi-session-doctor

诊断并修复因 `subagent/catalog` 版本不匹配而无法加载的 DeepSeek Harness（DSH）会话。

## 修复的问题

DSH 会话是一串带校验和的 Zstandard 帧：第 0 帧只有表头行，后续帧存放事件。加载器会按严格规则校验每个 `subagent/catalog` 事件。当会话含有当前加载器不接受的版本时，就无法加载：

- **外部写入的 v3** —— 带 `name` 字段的 `version: 3` 目录事件，由别的 DSH 运行时写入；当前加载器只接受 v0–v2。
- **错误的 v2+continuable 修复** —— 常见的错误修法：把 `version` 设成 2 却保留 `mode: "continuable"`。加载器要求 `version === 2` ⟺ `mode === "external"`，因此该组合仍被拒绝。

这两种原因都与插件或设置开关无关：会话加载只读取会话文件本身。

## 工具

安装并启用此 bundle 后，可用两个工具：

- `session_doctor` —— 只读诊断。列出每个 `subagent/catalog` 事件、哪些被加载器拒绝、是外部 v3 写入还是错误修复，以及帧结构是否健康。
- `session_doctor_fix` —— 在内存中构造修复后的文件并校验。默认演练（`apply: false`）；传 `apply: true` 时先写 `.bak.doctor-<utc>` 备份，再原子替换会话文件。修复后的文件保留仅含表头的首帧，并使用带校验和的帧。

修复后需**完全重启应用**（不是刷新浏览器），让网关从磁盘重新读取文件。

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

## 安全

- 诊断只读。
- 除非传 `apply: true`，修复不会写盘。
- 每次写盘前先把原文件复制到带时间戳的备份。
- 工具不会凭空新增或丢弃事件，只修改被拒绝的目录事实并重新编码帧。

## 许可

MIT
