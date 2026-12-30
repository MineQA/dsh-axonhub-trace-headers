# AxonHub × DSH 项目维护说明

最后核对：2026-12-30；当前安装与验证版本 DSH `0.4.0-rc.1`（历史真实验证基线 `0.3.0-rc.3` 仍保留支持），安装目录 `D:\DSH-NEXT`。当前公开补丁为 `@onesnowmen/dsh-axonhub-trace-headers@1.0.2`，GPL-3.0-only；首个公开稳定版为 `1.0.0`。公开仓库与 npm 归档是用户入口，本文是本仓库维护者的交接说明，不进入 npm 运行包。

`E:\dshTemp` 是 DSH 的共享默认工作区，不同对话可能并存，不应在它的根目录散放本项目文件。本项目全部收拢在下一级目录 `E:\dshTemp\dsh-axonhub-trace-headers\`；下文相对路径都以该目录为根。

包根目录的 `index.js` 是当前实际运行、会随 DSH 请求执行的 Host 插件；`legacy\axonhub-server-plugin\` 里的 `.axplugin` 是更早的 AxonHub 服务端插件交付物，两者不是同一层的插件。把历史服务端交付物与只读维护工具放进包内子目录不会让它们参与 DSH 运行；Host/Client 仍只由 `package.json` 声明的入口加载。

## 1. 目录与职责

| 路径 | 用途 | 维护注意 |
|---|---|---|
| `index.js` | Host 半：配置 schema、事件归属、写入 `AH-Thread-Id` / `AH-Trace-Id` | 运行时无文件、网络或密钥访问；不要重新引入临时诊断代码 |
| `client.js` | Web 半：在 pi-ai 供应商卡片中显示和保存每供应商设置 | 通过 `configForms` / `form.mutate` 写配置，不直接改 profile 文件 |
| `package.json`、`cordis.patch.yml` | 公开 npm 包声明、bundle 入口与默认插入配置 | 包是 ESM；测试脚本因此使用 `.cjs`；运行时包身份是 scoped，挂载 row id 不变 |
| `locale/*.json` | 插件清单/卡片的标题、描述等静态文案 | 卡片内联文案在 `client.js`，改文案时两处一起检查 |
| `README.md` | 面向使用者的行为与限制说明 | 行为改变时先更新这里 |
| `CHANGELOG.md` | 公开版本变更记录（含兼容范围、验证基线与打包说明） | 不进入 npm 九项归档，但随源码与版本标签公开 |
| `MAINTENANCE.md` | 本维护交接说明：安装关系、机制、验证与约定 | 目录、命令或维护流程改变时同步更新 |
| `test/*.cjs` | 可重复运行的 Host、子代理、Client 回归验证 | DSH 0.4.0-rc.1 基线为 44 + 46 + 12 项，全部通过 |
| `tools/explore-asar.cjs` | 通过 DSH 自带 Node 只读浏览 `app.asar` | 不运行 Electron GUI，不解包整个 `app.asar`；包是 ESM，工具须保留 `.cjs` |
| `.github/workflows/ci.yml`、`publish.yml` | GitHub 托管 CI 与受保护 OIDC 发布 | 发布只从 `v*` 标签；仅 publish job 可取得短时 id-token，不写入 npm token；不进入 npm 包 |
| `scripts/release-preflight.cjs`、`.check.cjs` | 发布元数据/标签/祖先/registry/真实归档闸门及离线规则回归 | 无第三方依赖，不进入 npm 包；新增或删除运行文件时同步精确的九项归档契约 |
| `legacy/axonhub-server-plugin/` | 历史 AxonHub 服务端插件源码 `manifest.json`、`plugin.js` 与打包产物 `dsh-session-trace.axplugin`（`example.dsh-session-trace 1.0.0`） | 已上传到 AxonHub；只把 `x-deepseek-harness-session-id` 映射成 traceId，不含权限/网络/UI；与 DSH Host 插件独立，不是 DSH 运行依赖 |

查找 DSH 安装代码时，`app.asar` 是归档，普通 grep/读取工具看不到内部。可在任意目录用绝对脚本路径（这里从 `/tmp` 启动，避免 DSH 可执行文件把启动器日志写进共享工作区）：

```bash
cd /tmp
ELECTRON_RUN_AS_NODE=1 "/d/DSH-NEXT/DSH NEXT.exe" /e/dshTemp/dsh-axonhub-trace-headers/tools/explore-asar.cjs show relative/path/in/app.asar 1 80
ELECTRON_RUN_AS_NODE=1 "/d/DSH-NEXT/DSH NEXT.exe" /e/dshTemp/dsh-axonhub-trace-headers/tools/explore-asar.cjs grep 'pattern' relative/dir 50 2
```

## 2. 公开安装与维护关系

### 现行自动发布：GitHub Actions + npm Trusted Publishing

- 正常版本发布只由公开仓库 `MineQA/dsh-axonhub-trace-headers` 的 GitHub Actions 执行，不在本机运行 `npm publish`/`pnpm publish`，不创建或保存长期 npm token，不在 GitHub Secrets 写入 `NPM_TOKEN`。
- `.github/workflows/ci.yml` 在 `main` 推送、PR、手动分派时运行于 GitHub 托管 Ubuntu + Node 24：检查 JS 语法、执行无需 DSH 安装的可移植 Client 12 项检查、离线验证发布闸门规则，并用真实 `npm pack --dry-run` 检查九个归档条目。它没有 `id-token: write`，不发布。Host/子代理验证仍需要安装版 Electron DSH 和真实 Schemastery，是本地发布回归，不冒充在 Ubuntu CI 运行。
- `.github/workflows/publish.yml` 只由推送 `v*` 标签进入发布；手动分派仅做 structural 验证，不发布。`verify` job 无 OIDC 权限；`publish` job 依赖它，使用 `environment: npm-release`，只有该 job 获 `id-token: write`，以 `npm publish --provenance --access public --tag latest` 发布。npm 包 Trusted Publishing 绑定 `MineQA/dsh-axonhub-trace-headers`、工作流文件名 `publish.yml` 和 Environment `npm-release`；GitHub Environment 对 `v*` 标签开放并设置发布审批。
- 正式流程：在 `main` 更新 `package.json`、`CHANGELOG.md` 的正式稳定 SemVer，通过 CI 后合并，再由受保护发布角色创建并推送 `v${version}` 标签。`scripts/release-preflight.cjs` 会拒绝标签与版本不一致、非正式 SemVer、错误包名/许可/公开访问/仓库地址、已存在版本、非 `origin/main` 祖先提交、归档缺文件或多余文件（工作流、脚本、测试、工具、历史资产都被排除）。`scripts/release-preflight.check.cjs` 是离线拒绝规则回归。`scripts/` 与 `.github/` 均不在 npm `files` 白名单内。
- 工作流返回成功不以刚发布后的即时 registry 回读为硬条件，副本传播需要时间。发布后用匿名读取核对版本、integrity 与 provenance，再在隔离 profile 安装；不要重发已接受版本或移动标签。`RELEASE_NPM_CLI=<npm-cli.js>` 仅是本机无系统 npm 时给预检脚本的 Node 工具路径，不是凭据。

- **2026-12-30 自动发布落地记录**：工作流、预检及维护说明提交 `43272d0` 已推送到公开 `main`。推送 CI [52714643778](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52714643778) 成功；手动分派 [52736818073](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52736818073) 的 `workflow_dispatch` 验证 job 成功、发布 job 被条件跳过，没有产生新 npm 版本。npm 包设置实际保存 GitHub Actions Trusted Publisher：`MineQA/dsh-axonhub-trace-headers` / `publish.yml` / `npm-release`，允许 `npm publish`（直接发布所需）与固定的 `npm stage publish`，未授予独立 dist-tag 管理；重新加载可见绑定与 `Pending validation`。GitHub 同名 Environment 已保存：Required reviewers 包含 `MineQA`，未启用管理员绕过、等待计时器或 self-review 禁项；部署规则仅允许 `v*` 标签（零分支、一标签）。**Pending validation 不等于 OIDC 已成功上线**；下一次真实发布才会验证信任，本次 npm 显示须在 2027-01-01 10:41 UTC 前发布，否则按 npm 提示处理失效/重建。截至记录时公共 registry 仍 `latest=1.0.0`，没有新版本。
- **2026-12-30 首次由 GitHub Actions 完成真实 npm OIDC 发布（上条 Pending validation 已解除）**：正式补丁 `1.0.1` 的发布提交 `6e61895` 通过推送 CI [52740445321](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52740445321)；注释标签 `v1.0.1` 指向该提交并触发 [52740655386](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52740655386)。verify job 成功，经 `MineQA` 在 `npm-release` 明确批准后 publish job 从开始到完成全部成功，包括 OIDC 发布及 provenance。npm 页面重新读取显示可信发布者 `MineQA/dsh-axonhub-trace-headers` / `publish.yml` / `npm-release` 为 **Valid**（不再 Pending），包页面显示 `1.0.1 Public`，版本旁有已验证标记。
- **`1.0.1` registry 与隔离安装验收**：2026-12-30T11:40:39.255Z 发布，`latest=1.0.1`，GPL-3.0-only，npm 记录发布者为 `GitHub Actions <npm-oidc-no-reply@github.com>`（非本机交互用户）。公开归档 23,558 字节、9 文件，SHA-256 `7c1a632593260f0862e2c578883b28529bf5e6a1557e389d258d49de64ef698c`，SHA-1 `a8c4554c87c4e6419d6e95ee2a6d8054c305ee07`；匿名下载重算 SHA-512 与 registry `dist.integrity` 一致。registry attestation 端点同时返回 publish 与 SLSA provenance v1；解码 provenance 的 workflow 为 `https://github.com/MineQA/dsh-axonhub-trace-headers/.github/workflows/publish.yml`、`refs/tags/v1.0.1`，builder 为 GitHub hosted runner，invocation 指向本次运行 attempt 1。全新 npm consumer 安装两包后 `npm audit signatures` 退出 0，invalid/missing 均为空。
- **隔离 DSH 安装未扰动 desktop**：在仓库外既有临时 `online-smoke` profile 用真实 DSH `plugin add @onesnowmen/dsh-axonhub-trace-headers@1.0.1` 在线升级成功，依赖精确为 `1.0.1`，`--dump-config` 解析 scoped 模块；安装的 9 个文件与匿名下载 tarball 解包后的文件逐字节 SHA-256 全部一致。desktop profile 不在此次验证中升级，仍保留已安装的 `1.0.0`；本次未重新做桌面窗口点击或真实模型抓包，也不声称已验证它们。

### DSH `0.4.0-rc.1` 兼容维护（2026-12-30）

- **阻塞原因**：升级后的实际运行版本为 `0.4.0-rc.1`，desktop profile 保留的 registry `1.0.0` 被 `evaluatePluginCompatibility` 以 `incompatible-version` 拒绝：`engines.dsh` 仍是 `^0.3.0-rc.3`。这不是运行时接口报错，也没有修改或豁免用户 profile 来绕过检查。
- **上游公开版本核对**：发布维护时匿名读取 npm registry，`dist-tags.latest` 与 `next` 已是 `0.4.0-rc.2`（2026-12-29T11:51:58.925Z），`alpha` 是 `0.4.1-alpha.1`；本机实测目标是 `0.4.0-rc.1`（2026-12-26T16:31:22.367Z）。对应 GitHub `deepseek-ai/deepseek-harness` releases：`rc.2` 仅修复新文件权限（0644）与特定结束轮次的分叉按钮，未列 API 变更；`0.4.1-alpha.1` 有 Cordis 生命周期、pi-ai 1.12 等后续迁移项，**未安装未实测**。`^0.4.0-rc.1` 按 semver 可接受后续 `0.4.x` 预发布（包括 `0.4.1-alpha.1`），这是范围的向前兼容余量，不是逐版本验证声明。
- **范围选择**：`engines.dsh` 改为 `^0.3.0-rc.3 || ^0.4.0-rc.1`。用 DSH 0.4.0-rc.1 携带的真实 `semver@7.8.5`、按 DSH 的 `{includePrerelease:true}` 判定：接受 `0.3.0-rc.3`、`0.3.0-rc.4/5`、`0.3.0`、`0.3.x`、`0.4.0-rc.1/2`、`0.4.0`、`0.4.x`（含范围内的后续预发布）；拒绝 `0.3.0-rc.2`、`0.4.0-alpha.1~3`、`0.5.0-rc.1` 和 `0.5.0`。没有使用 `>=0.3.0-rc.3 <0.5.0`，因为 `includePrerelease` 会连未适配的 `0.4.0-alpha.*`、`0.5.0-rc.*` 也放行。
- **`rc.1` 发布说明与升级指南审阅**：`0.4.0-rc.1` 是汇总自 `0.3.0-rc.5` 的候选版。读取安装版 `upgrade-guide/README.md` 中 `v0.3.0-rc.3` 至 `v0.4.0-alpha.3` 各节，直接对照 `agent-carrier`、`auxiliary-models`、`subagent-fork-step`、`subagent-results`、`cordis-event-options`；其余（工具注册表迁移、工作区/Forge/搜索/远程停止、CUA、PTC、凭证等）不触及本插件使用的接口而跳过。`0.4.1-alpha.1` 的独立升级说明未作为本机安装版验证。
- **安装版接口核对**：`PiAiRequestHeaderContext` 仍含 `provider/model/baseURL/sessionId/purpose`，waterfall 仍为 `llm-pi-ai/request-headers(request, headers, next)`，`requestHeaders` 先调用贡献者再只覆盖 `attributionHeaders()`（`rc.1` 仅 `user-agent`）。Agent 事件仍为同一组名称和作用域注入载荷；`agentEvents` 现在注入 `agent` 并采用 `scopeTarget(agent,agent)`，根上下文监听器未限定作用域仍可观察全部。`Agent.id/session.id/session.header`、`SubagentRuntime.rootOf(agent)` 返回 Agent 的形状保留；但 `rc.1` 对没有活跃 owner 的已委托子代理调用 `rootOf` 会抛错，Host 原本的 `try/catch` 加已观察根缓存/`header.parentSession` 后备可正确处理，已新增回归。Client 的 `configForms.get/whileServed/mutate`、`ProviderDirectoryEntry.provider`、locale `register/bind` 与设置插槽约定保留。真实 `Schemastery` projection、Host 44 项、子代理46项、Client12项全部通过；运行代码只为说明新 purpose 增加注释，算法无需迁移。
- **新 purpose `'translation'`**：`rc.1` 将翻译改为 `auxiliary-model`，`dsh-experimental-translator` 以 `purpose:'translation'` 调模型；该调用只从 route 构造 `prepareCall`，不传 `sessionId`，因此插件不写任何头，也不会将界面发起的独立翻译并入活跃 Trace。若未来调用方带 `sessionId`，该 purpose 按会话级辅助调用只写 Thread，不写 Trace；Host 注释与回归已固化此约定。普通/自动审查/轮内压缩/标题/时间线仍按原规则。

- **`1.0.2` 发布与 provenance 验收**：发布提交 `034c0ef2d5394cfc292f1698a47593f345b93ca1` 已推送到公开 `main`，推送 CI [52786264950](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52786264950) 成功；同提交的注释标签 `v1.0.2` 触发 Publish [52786396026](https://github.com/MineQA/dsh-axonhub-trace-headers/actions/runs/52786396026)，verify job 成功，经 `MineQA` 批准 `npm-release` 后 publish job 成功。npm 记录发布时间 `2026-12-30T16:07:07.005Z`，`latest=1.0.2`、GPL-3.0-only、`engines.dsh=^0.3.0-rc.3 || ^0.4.0-rc.1`，发布者为 `GitHub Actions <npm-oidc-no-reply@github.com>`。匿名 tarball 24,017 字节、精确9文件，SHA-256 `f2d2c0ef24754777034968dbe97faf05bae79f3d9fdd401acbe7f3004c4b714c`、SHA-1 `8de35ec92f1688866720f01f0383bf702d22e398`；重算 SHA-512 与 `dist.integrity` 一致，解包九文件与标签源码逐字节相同。registry attestations 返回 publish 与 SLSA provenance v1；解码得 workflow 为 `MineQA/dsh-axonhub-trace-headers/.github/workflows/publish.yml`、`refs/tags/v1.0.2`、gitCommit `034c0ef…`、builder 为 GitHub hosted runner、invocation 为本次 run attempt 1。全新临时 npm consumer 安装该版本后 `npm audit signatures` 退出 0，报告1个已验证 registry 签名和1个已验证 attestation。
- **隔离安装与 desktop 升级验收**：先用 `pnpm pack` 的本地 `1.0.2` 归档在临时 `DSH_HOME` 的全新 `rc1-smoke` profile 中通过真实 DSH `plugin add` 安装；`--dump-config` 解析出 scoped 模块及默认 AxonHub 配置，安装九文件与归档逐字节一致。发布可见后，在本机 desktop 用受支持的 `plugin_manager` 流程升级：`install_bundle @onesnowmen/dsh-axonhub-trace-headers@1.0.2` 因同名 `1.0.0` 已安装返回 `already-installed`，按工具指引先 `remove_bundle` 旧包（`application: applied`），再 `install_bundle` 精确版本 `1.0.2`（`application: applied`、`changed:true`、`warnings:[]`、`version:1.0.2`）。fresh `list_plugins` 显示 row `include:axonhub-session-trace-headers`、模块 scoped、`enabled:true`、`fiberPhase:active`；fresh `list_bundles` 显示 `@onesnowmen/dsh-axonhub-trace-headers@1.0.2`、`installed:true`、`enabled:true`、无 `incompatible-version` 或其它 error。profile 依赖精确为 `1.0.2`，安装的九个文件与匿名 registry tarball 逐字节相同，`cordis.patch.yml` 与升级前备份一致，其他依赖未改变（仅 profile bundles 列表中该包位置因重装移到末尾）。升级前备份位于临时目录 `/tmp/desktop-profile-backup-20261231/`，不是长期配置来源。

### 历史交付与公开安装关系

- npm 包：`@onesnowmen/dsh-axonhub-trace-headers@1.0.0`，许可证 `GPL-3.0-only`。公开用户通过 DSH 插件管理器安装；归档只含 `index.js`、`client.js`、`cordis.patch.yml`、locale、icon、README 和 LICENSE，不含测试、工具或历史交付物。
- 插件 row id 仍为 `axonhub-session-trace-headers`，Client 模块注册 id 与包名均为 `@onesnowmen/dsh-axonhub-trace-headers`。Host/Client 运行代码与旧私有开发包相同，只改包身份与发布元数据。
- 旧 `@local/axonhub-session-trace-headers` 只曾是本地链接名称，不是可从 npm 安装的公开包。发布后不得恢复该临时身份；迁移说明见公开 README，安装后应核对 profile 来源为 registry，而不是 `link:`。
- DSH 将插件配置按 row id 保存在 profile 的 `cordis.patch.yml` 覆盖层。改包名后旧覆盖层可能含旧模块名；隔离夹具与真实 desktop 均观察到 DSH 会提示 `patch: name mismatch ... skipping` 并跳过它，新 scoped bundle 仍按自己的默认配置加载。`ConfigEditor.remove()` 只接受 profile patch 新增的 insert 行，重置配置也不会删除带旧 `name` 的覆盖行，因此旧 `@local` 行需先备份后一次性人工清理，不要同时加载两个相同 row id。默认配置不保留旧行里针对已不存在供应商的禁用项；有实际自定义设置的升级者应在安装后重新选择。
- 本机维护者如需修改 Host/Client，先从 registry 安装状态明确切回受控开发链接，或发布新的补丁版本后在线更新；不要让 canonical 工作区源码变化被误认为已更新 registry 安装副本。运行中重载需确认插件仍 active 且 `failed:0`；仅改 README/测试不需要重载。
- 修改代码后先在独立干净工作树构建/测试并公布新版本，不覆盖已发布版本。公开源码标签、npm tarball 和许可证必须对应同一个提交；发布前检查归档不含本机路径、私钥、日志或维护工具。

### 2026-12-30 公开上线与本机切换记录

- `onesnowmen` 交互认证并完成 2FA 后发布 `@onesnowmen/dsh-axonhub-trace-headers@1.0.0`。registry 匿名读取 HTTP 200，`latest=1.0.0`，许可证 `GPL-3.0-only`，发布时间 `2026-12-30T08:04:08.201Z`；公开 tarball 匿名下载 23,584 字节，与本地产物逐字节相同，SHA-256 `4f096d869af0cc4f3d711b9d71961d997210fddb06ecef79d65c7abc77b483ef`，SHA-512 integrity 与 registry 相符。npm 新包暂存时自动生成的 `0.0.0-stage` 是内部占位，稳定 `latest` 指向正式 `1.0.0`。
- 干净隔离 DSH profile `online-smoke` 用真实 `dsh plugin --profile online-smoke add @onesnowmen/dsh-axonhub-trace-headers@1.0.0` 从公共 registry 安装成功；profile 依赖精确版本而非 `link:`，`--dump-config` 将其解析为 scoped 模块，安装副本的 `index.js`、`client.js`、`LICENSE` SHA-256 与打包前源码一致。
- 本机 desktop profile 通过插件管理器移除旧 `@local` 链接条目并安装 registry `1.0.0`，结果 `application: applied`、`warnings: []`；`list_plugins` 显示模块 `@onesnowmen/dsh-axonhub-trace-headers` enabled 且 `fiberPhase: active`。profile 依赖不再含旧名或 `link:`，新 patch 默认为 `AxonHub.enabled=true`、`threadHeader=true`、`traceHeader=true`，子代理未保存时仍按 `independent`。
- 切换前备份了 profile 与配置。旧保存覆盖层中实际有效的 `AxonHub.enabled=true` 由新包默认值等价恢复；旧 `asd.enabled=false` 是未配置供应商的遗留项，不再保留。已比对备份确认只移除了旧模块名的不匹配覆盖块，其余 profile YAML 不变。没有对用户发起新的模型网络调用或验证重载后请求头抓包，运行中生效的证据是插件管理器 active 状态、registry 安装副本哈希与配置组合结果。

## 3. 请求归属规则

所有规则只对已启用且请求带 DSH `sessionId` 的供应商生效；每个供应商单独配置。

| 请求类别 | `AH-Thread-Id` | `AH-Trace-Id` |
|---|---|---|
| 普通对话调用（`purpose` 未定义） | 当前代理所属 Thread | 活跃轮次的有效锚点 |
| 轮内自动压缩（`purpose='compaction'` 且轮次仍活跃） | 当前代理所属 Thread | 同一活跃轮次锚点 |
| 自动审查（`purpose='auto-review'`） | 当前代理所属 Thread | 仅当对应代理轮次仍活跃 |
| 标题生成、时间线报告、未知 purpose | 当前代理所属 Thread | 不写，让 AxonHub 单独形成 Trace |
| 空闲时手动 `/compact` | 当前代理所属 Thread | 不写；`idle`/`disposed` 已清除活跃轮次 |
| 尚无可观察活跃轮次的调用 | 当前代理所属 Thread | 不写；不要用 session 级伪 Trace 回退 |

`agent/inbox/claimed` 在 `pre-step` 和模型调用之前发生。每个新轮次先建立自己的 `ownTraceId=${agentSessionId}:t${turn}`；若领取的是带因果锚点的消息，有效 `traceId` 取继承锚点，否则等于自己的令牌。`turn` 来自 DSH 持久轮次编号，不一定从 1 开始。

### 子代理的三档设置

每供应商的 `subagentCalls`：

| 值 | Thread | Trace | 说明 |
|---|---|---|---|
| `independent`（默认，旧配置回退值） | 子代理自己的 sessionId | 自己的 `ownTraceId` | 兼容升级前行为 |
| `shared-thread` | 根的 sessionId | 自己的 `ownTraceId` | 会话树合并显示，但每个代理的轮次仍可单独分析 |
| `shared-trace` | 根的 sessionId | 有效继承锚点；无锚点则自己的令牌 | 将根用户轮次及其触发的子代理工作放进同一 Trace |

- 只有 `origin:'subagent'` 的后代参与合并。普通 fork、side conversation、rewind 即使有 `parentSession` 也保持独立。
- 根解析优先使用运行中的 `SubagentRuntime.rootOf(agent)`，并保留从 `SessionHeader.parentSession`、`subagent/start` 观察到的持久边作冷恢复回退。
- 三档按供应商生效。父子可以由不同供应商处理；共享 Thread/Trace 不意味着整个会话的每个供应商都被强制改写。
- AxonHub 的同一 Trace 有路由/缓存亲和，也有分组价值；推荐一条 Trace 约 10–50 个请求、最大约 100。整棵大树放进一个 Trace 可能超过建议值，此时优先 `shared-thread`。
- 根用户轮次的锚点来自正常用户输入。对空闲子代理的新人工消息建立子代理自己的新锚点，不借用父代理当时恰好活跃的轮次。

### 消息因果锚点

1. `agent/inbox/inserted` 时检查消息 `source.kind`，只处理 `agent-message`（任务发送、follow-up、steer）和 `subagent-settled`（完成通知）。
2. 发送者 `source.senderSessionId` 若正在运行，取其当前有效锚点；若已空闲或 disposed，取其最近锚点。
3. 锚点挂在**消息对象本身**上，不按接收者或时间猜测。`agent/inbox/claimed` 领取消息时消费该绑定，并将它用于接收者新轮次。
4. 因此后台子代理在父轮次结束后仍保留开始时继承的锚点；完成通知唤醒空闲父代理时也沿用原任务锚点。对运行中子代理 steer 不改变已经开始的轮次。
5. 若只观察到 `agent/pre-step` 而没有 `claimed`，会从 `payload.messages` 中寻找带锚点的消息后启动/确认轮次；完全无因果证据则独立起 Trace。

### 状态与容量

- `activeTurns`：每个 agent session 当前轮次 `{ turn, ownTraceId, traceId }`。`idle` 或 `disposed` 清除；收到重复同 turn 的 `claimed` 不重置已继承锚点。
- `lastAnchors`：每个 agent 最新轮次锚点的短期记录，TTL **6 小时**、容量 **1024** 个 session，超出时删除最旧项；过期时惰性删除。只用于归属迟到消息或完成通知，不用于给空闲辅助请求补写 Trace。
- `messageAnchors`：消息对象到锚点的 `WeakMap`。领取时删除绑定；不阻止消息 GC。
- `parents` / `runtimeRoots` / 已观察到的 session 信息：用于根解析。不把无关 fork 加入 subagent 父边。
- 上述内存状态不持久化；插件轮中途重载或漏掉入队事件时保守回退，不推断不明来源的旧锚点。

### 已知且接受的边界

- **旧任务通知遇到父代理已在新用户轮次运行**：父代理当前轮次不会被改写成旧 Trace；旧子代理此前调用留在旧 Trace，父代理对通知的处理计入当前轮次。这是“一个活跃轮次只有一个 Trace”的必然重叠边界。
- 用户关闭 `threadHeader` / `traceHeader` 时不会由共享模式强制写回。
- `shared-thread` / `shared-trace` 的主题是因果合并，不是分布式强一致事务。极晚通知、重启后没有持久因果边、漏事件均按上述保守规则回退。

## 4. 配置与实现约束

- 每供应商字段默认：`enabled=false`、`threadHeader=true`、`traceHeader=true`、`subagentCalls='independent'`。只有 bundle 预设把 `AxonHub` 的 `enabled` 设为 `true`。
- `Config.toJSON()` 必须保持手写的 Schemastery wire 形式 `{uid,refs}`；`type:'dict'` 需要 `inner` 条目 schema、`sKey` 与引用表。改成普通 JSON 描述树会让真实 `new Schemastery(...)` 丢字段。
- 只有 `providers` 的 dict 节点带 `meta.volatile`，map 的键是动态的、条目内容是非 volatile 的。DSH 不允许在 volatile 字段下再嵌一个 volatile 字段；`isVolatilePath` 已覆盖整个动态 map。改 schema 后必须跑真实安装版 Schemastery 的 projection 测试。
- `subagentCalls` 是三个 const 分支的 union；Host 校验另有 `normalizeEntry`，Client 读取另有白名单/回退，三层都要同步维护，防止旧配置或非法值产生未归属行为。
- Client 在 `settings.models.provider-card` 的 `llm-pi-ai` key 注册额外面板，只用 `ctx.configForms.get('axonhub-session-trace-headers')`、`whileServed` 和单字段 `form.mutate([{op:'set',path:['providers',providerId,field],value}])`。不要改成直接写 profile 或覆盖其他设置。
- 卡片只对 `configured===true` 的已保存 pi-ai 供应商显示；草稿卡片为空。React 用 `require('react')`，模块加载走 `window.__ModuleLoader__.load`，文本走 Client locale 服务。
- DSH 已声明的真实 purpose：普通请求 `undefined`，自动压缩 `compaction`，标题 `session-title`，自动审查 `auto-review`，时间线报告 `timeline-report`。未知 purpose 当前保守地只写 Thread；如果升级后发现新 purpose，先读取它的调用位置和生命周期，再决定是否加入 `TURN_PURPOSES`。

关键安装源码位置（供升级时用 explorer 重读）：

- pi-ai：`node_modules/@deepseek-ai/dsh-llm-pi-ai/src/{adapter,types}.ts`；请求头 waterfall 为 `llm-pi-ai/request-headers`，上下文有 `provider/model/baseURL/sessionId/purpose`，监听器必须 `return next()`，抛错会 fail closed。
- Agent 身份：`dsh-agent/src/types.ts` 的 `Agent.id` 与 `dsh-agent/src/runtime-types.ts` 的 `agent.session.id`；不要依赖不存在的 `agent.sessionId` 或把 `turn` 当字符串以外的类型。
- 事件时序：`dsh-agent-loop/src/agent.ts` 的 `inbox.claim` → `agent/inbox/claimed` → `agent/pre-step` → step/start → 模型请求；轮到末尾清理活跃轮次由 `agent/status` / `agent/disposed` 驱动。
- 自动压缩：`dsh-compaction-basic/src/index.ts` 在 `agent/pre-step` 中可触发轮内压缩；手动 `/compact` 在轮次之间无活跃轮次。
- 设置投影：真实 `@deepseek-ai/schemastery` 与 `dsh-settings` 的 `plainSchema` / `volatileForm` / `isVolatilePath` 是行为基准，不用手写假 schema 替代。

## 5. 验证与维护流程

使用 Bash 和 DSH 自带 Node（普通 PATH 上没有合适的独立 Node）。脚本自定位，可从任意目录执行；下面从 `/tmp` 启动，避免嵌入式 Electron 的 crashpad 消息在共享工作区根目录生成 `debug.log`：

```bash
cd /tmp
ELECTRON_RUN_AS_NODE=1 "/d/DSH-NEXT/DSH NEXT.exe" /e/dshTemp/dsh-axonhub-trace-headers/test/verify-host.cjs
ELECTRON_RUN_AS_NODE=1 "/d/DSH-NEXT/DSH NEXT.exe" /e/dshTemp/dsh-axonhub-trace-headers/test/verify-subagents.cjs
ELECTRON_RUN_AS_NODE=1 "/d/DSH-NEXT/DSH NEXT.exe" /e/dshTemp/dsh-axonhub-trace-headers/test/verify-client.cjs
```

当前基线（DSH `0.4.0-rc.1` 安装版）：

- `verify-host.cjs`：**ALL CHECKS PASSED: 44**。静态检查、用安装版 `semver` 验证 `engines.dsh` 接受当前运行版本与各边界（拒绝 `0.3.0-rc.2`、`0.4.0-alpha.3`、`0.5.0-rc.1`、`0.5.0`）、真实安装版 Schemastery、volatile projection、配置归一化/保存路径、普通与辅助请求、新增 `translation` 独立归属、显式禁头等。测试只要求当前运行版本在范围内，不锁死到某一个补丁，便于后续升级。
- `verify-subagents.cjs`：**SUBAGENT CHECKS COMPLETE: 46 passed**。三档模式、多级/冷恢复、runtime root、`rc.1 rootOf` 对非活跃子代理抛错后保留已观察根、普通 fork 排除、后台延续、follow-up/steer、完成通知唤醒、人工直接联系、重叠边界、TTL/容量、缺事件回退。
- `verify-client.cjs`：**CLIENT CHECKS COMPLETE: 12 passed**。延迟 CJS 注册、React hook shim、三档展示、旧值/非法值回退、保存仅改目标字段、失败提示等。

脚本按自身位置解析包根目录；Host/Schemastery 路径默认从运行自己的 DSH 可执行文件推导，也可用 `DSH_INSTALL_ROOT` 指向另一安装目录。测试不硬编码 `E:\dshTemp`，整个项目搬走仍可运行；测试从源码仓库而非 npm 运行归档取得。测试仍在 Windows/MSYS 下用 DSH 可执行文件运行。升级 DSH 后先重跑；事件或内部 API 变化导致失败时，用 `tools/explore-asar.cjs` 对照新安装源码，再调整实现和夹具。

建议修改顺序：

1. 先读安装版对应源码及本目录的 `README.md`、`MAINTENANCE.md`，确认事件/配置契约。
2. 修改 Host、Client、locale、README；跨多个区域优先一次补丁。
3. 跑三组脚本。若需要真实运行验证，重载插件、检查 profile 日志的 active/failed；临时诊断只能是临时的，采集后撤销并再次重载，确认最终运行源没有诊断写文件代码。
4. 只有实际做过对应验证才更新“已验证”声明；不把夹具结果写成线上 UI 或服务端已验证。

## 6. 已做过的真实验证与未验证项

真实运行（2026-12-25，DSH `0.3.0-rc.3`）：

- 普通请求与同轮自动 `compaction` 实际携带根会话 Thread 与根 `${sessionId}:t7` Trace。
- 通过只读短任务做过一次真实原生子代理委派：子任务以 `agent-message` 入队并带根 `:t7` 锚点；子代理自己的 session id 与 `turn=1`；runtime 根解析为父根会话，内部有效 Trace 为继承根 `:t7`。当时供应商仍为默认 `independent`，所以子代理真实发出的头是自己的 Thread 和自己的孩子 `:t1` Trace——这是兼容默认值生效的证据，不是共享模式线上验证。
- 子代理结束后的 `subagent-settled` 通知观察到发送者最近锚点仍为根 `:t7`。真实模型 prober 会消耗一次模型调用，不是自动回归测试的一部分；测试夹具已覆盖各分支。
- 临时诊断已从源码与工作区完全移除，最终插件运行源无 `node:fs`、写日志、网络或密钥读取。

DSH `0.4.0-rc.1` 验收（2026-12-30）：

- 安装版真实 `Schemastery`/Host/子代理/Client 三组回归为 **44 / 46 / 12 项通过**；旧 `0.3.0-rc.3` 真实验证是历史证据，不回写成在 `0.4` 上重新抓包。
- DSH `0.4.0-rc.1` 对 `1.0.1` 的拒绝首先由真实 `list_bundles` 返回 `incompatible-version` 复现；兼容判断源码确认使用 `semver.satisfies(runtimeVersion, range, {includePrerelease:true})` 且 `engines.dsh` 单独决定。实际安装/激活与发布验收数据见第2节对应记录。

DSH `0.4.0-rc.1` 运行状态：

- 本机 desktop 在 `1.0.2` 安装/启用后日志 `plugins.summary` 为 `entries:268, enabled:239, active:239, failed:0, notLoaded:0, pending:0`；插件 row 和 Host/Client bundle 均为 active。此次升级验证到“真实安装、组合、激活、文件一致、源码契约与回归”；没有在重载后再次抓取模型请求的实际网络头，也没有恢复 Edge/UI 人工检查。头注入正确性依据 rc.1 安装源码不变的 waterfall 契约与本地回归。

未验证/仍需真实施用时确认：

- `shared-thread` 与 `shared-trace` 的实际头选择由事件夹具验证；没有把生产供应商设置切到共享模式做线上观测。
- 未恢复 Edge/UI 检查，未验证 AxonHub 网页对新共享视图的呈现或统计；只依据 AxonHub 的协议语义与本地实际头发送。不要声称已经做了 UI 验证。
- 服务端 `.axplugin` 的上传验证是更早独立阶段，后续 DSH 插件改动不会自动更新它，也没有证据说明两者需要一起部署；当前 Session Trace 目标由 DSH 请求头实现。

## 7. 整理约定

本项目只把运行源码包、文档、三套测试、一个只读工具和历史服务端交付物保留在自己的下一级目录中；共享工作区 `E:\dshTemp` 根目录只出现 `dsh-axonhub-trace-headers\`。已删除一次性的 ASAR 搜索脚本、调试监听脚本、旧实验输出和临时日志。以后临时脚本放 `/tmp` 等共享工作区之外的位置或在结束前删除；保留在 `tools/` 的应是可重复使用的只读工具。测试只保留三套会维护的回归脚本，改名前同步更新使用 README、本说明及项目记忆中记录的验证命令。

嵌入式 DSH/Electron 即使以 `ELECTRON_RUN_AS_NODE=1` 运行脚本，也会在当前目录创建 `debug.log` 记录 crashpad 的无权访问提示（GUI 本身或正常启动器日志不受影响）。这是持续可再生的启动器噪声，不是插件运行日志；在 `/tmp` 运行测试即可让它落在共享工作区之外，若出现于共享工作区或项目目录直接删除即可。
