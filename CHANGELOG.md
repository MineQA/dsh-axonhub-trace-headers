# Changelog

本文件记录公开包 `@onesnowmen/dsh-axonhub-trace-headers` 的版本变更；运行时行为以对应版本的 `index.js`、`client.js` 与 `README.md` 为准。

## [1.0.2] - 2026-12-30

### Compatibility

- 将 `engines.dsh` 从 `^0.3.0-rc.3` 放宽为 `^0.3.0-rc.3 || ^0.4.0-rc.1`，同时保留 `0.3.x` 并允许 `0.4.0-rc.1` 及之后的 `0.4.x` 安装；`0.4.0-alpha.1` 至 `0.4.0-alpha.3` 与 `0.5.x` 仍被拒绝。
- 在 DSH `0.4.0-rc.1` 安装版上完成 Host、子代理与 Client 回归（44 + 46 + 12 项）；原有 `0.3.0-rc.3` 验证基线保留。
- 对照 `0.4.0-rc.1` 的升级指南与真实安装源码，确认 pi-ai 请求头上下文、Schemastery 设置投影、ConfigForm、locale 与 Agent/Subagent 事件形状无需运行时改写。
- 明确辅助模型新增的 `translation` purpose：它属于独立辅助请求，不并入活跃用户轮次；当前内置翻译不携带 `sessionId`，因此插件不写任何头。未知 purpose 仍保守地只写 Thread（在确有 `sessionId` 时）。
- 增加真实安装版 `semver` 的版本范围回归，以及 rc.1 `SubagentRuntime.rootOf` 对空闲/非活跃子代理抛出后仍保有已观察树根的回归。

### Packaging

- npm 归档成员仍为精确的九项，仅版本与引擎声明改变；未新增运行时依赖或权限。

## [1.0.1] - 2026-12-30

### Packaging

- 由 GitHub Actions 经 npm Trusted Publishing（OIDC）重新发布 `1.0.0` 的运行时并生成 provenance；无行为变更。

## [1.0.0] - 2026-12-30

### Initial release

- 作为 `@onesnowmen/dsh-axonhub-trace-headers` 首次公开发布，采用 GPL-3.0-only。
- 提供每供应商 `AH-Thread-Id` / `AH-Trace-Id`、普通与辅助调用分层归属、三档子代理归属（`independent`、`shared-thread`、`shared-trace`）及供应商卡片设置。
