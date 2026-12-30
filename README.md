# AxonHub 会话追踪请求头

为 pi-ai 的模型请求写入 AxonHub 原生 `AH-Thread-Id` 与 `AH-Trace-Id`。每个供应商在「设置 → 模型」的供应商卡片内单独配置，默认只有 AxonHub 预设启用。

## 安装与许可

通过 DSH 的插件管理器从 npm 安装 `@onesnowmen/dsh-axonhub-trace-headers@1.0.2`。包名为 `@onesnowmen/dsh-axonhub-trace-headers`，插件挂载 id 与设置卡片仍使用 `axonhub-session-trace-headers`。首个公开版本 `1.0.0` 采用 **GPL-3.0-only**，当前补丁发布及后续正式版本由 GitHub Actions 经 npm Trusted Publishing（OIDC）发布并生成 provenance；许可证全文见仓库中的 [LICENSE](./LICENSE)，公开源码、问题反馈和版本标签位于 [MineQA/dsh-axonhub-trace-headers](https://github.com/MineQA/dsh-axonhub-trace-headers)。

- 插件在 DSH `0.3.0-rc.3` 与 `0.4.0-rc.1` 上实测；`1.0.2` 起清单声明 `^0.3.0-rc.3 || ^0.4.0-rc.1`，同时保留 `0.3.x` 兼容并接受从 `0.4.0-rc.1` 起的 `0.4.x`。版本范围只说明可安装，不代表其中每个预发布版本都已逐一验证；`0.4.0-alpha.1` 至 `0.4.0-alpha.3` 不在范围内。
- 运行时无需安装运行依赖或执行构建脚本，读取/写入的是请求头与 DSH 设置，不自行联网、不保存独立用户数据库。
- 供应商选项仍由 DSH 设置保存。若曾安装未公开的 `@local` 开发包，改包名前请先移除旧本地条目并安装 scoped 包，再按需要重新选择供应商选项；不要把 `@local` 当作可从 npm 取得的包名。

## 普通调用与辅助调用

- **Thread**：启用供应商的所有带 DSH `sessionId` 的请求都写 Thread，包括标题生成、上下文压缩、自动审查和时间线报告。
- **Trace**：普通调用、`auto-review` 以及活跃轮内触发的 `compaction` 共享当前轮次的 `${sessionId}:t${turn}`。
- 标题生成、时间线报告、辅助模型翻译（DSH `0.4.0-rc.1` 引入的 `translation`）和未知 purpose 不并入活跃轮次 Trace；带 `sessionId` 时只写 Thread，由 AxonHub 各自生成独立 Trace。当前内置辅助模型翻译请求不携带 `sessionId`，因此插件不写任何头。
- 空闲时的手动 `/compact` 不属于仍活跃的轮次，也只写 Thread；不沿用已经结束的父轮次。

## 子代理归属

每个供应商另有「子代理归属」选项，旧配置缺省为 **独立 Thread / Trace**，升级不会改变已有归属。

| 选项 | 子代理 Thread | 子代理 Trace |
|---|---|---|
| 独立 Thread / Trace（默认） | 子代理自己的 DSH `sessionId` | 子代理自己的 `${childId}:t${turn}` |
| 共享根 Thread（Trace 独立） | 根会话的 `sessionId` | 仍为 `${childId}:t${turn}` |
| 继承根用户轮次 Trace | 根会话的 `sessionId` | 触发该工作的根用户轮次锚点，例如 `${rootId}:t6` |

只有 DSH 标记为 `origin: subagent` 的会话才参与归并。普通 fork、side conversation 和 rewind 即使带 `parentSession` 也保持独立。父、子、孙代理可以由不同供应商处理；继承行为只对启用了插件的供应商生效，各供应商可以选不同模式。

### 继承 Trace 的时机

- 父代理启动子代理时，子代理继承父代理当前执行锚点；孙代理沿同一因果链继承根用户轮次的锚点。
- 锚点在消息进入子代理 inbox 时确定：初始任务和 `send_message` 是 `agent-message`，完成通知是 `subagent-settled`，二者都带发送者 session id。
- 后台子代理在父代理结束本轮甚至开始下一用户轮次后，仍使用最初继承的锚点，直到它自己的这一轮结束。
- 给空闲子代理的新 follow-up 启动子代理的新一轮，并继承发送者当时所在轮次的锚点。对运行中子代理的 steer 不切换当前轮次锚点。
- 子代理的完成通知唤醒已空闲的父代理时，父代理沿用该任务的原锚点；下一次真正的人工输入才创建新 Trace。
- 人工直接给子代理发新消息会为该子代理建立自己的新锚点，不借用父代理当时恰好正在运行的轮次。

### 已知边界

完整继承是因果归因，不是服务端强一致的分组：

- 若旧后台任务的完成通知到达一个**已经在新用户轮次中运行**的父代理，父代理这一原子轮次不能拆成两个 Trace。父代理保留其当前新轮次锚点；旧子代理已发出的调用仍在旧锚点。之后父代理对通知的处理计入当前轮次。
- 手动关闭 `threadHeader` 或 `traceHeader` 仍分别关闭对应头；共享模式不会强制写入用户已禁用的头。
- 如果插件在一轮中途重载、或没有观察到消息入队事件，就没有可靠的因果边；该轮回退为代理自己的锚点，不借用不明来源的旧锚点。活动轮次结束后只保留有限时间、有限数量的最近锚点用于归属迟到的完成通知，绝不用于给空闲辅助调用补写 Trace。
- 一个 Trace 覆盖整棵代理树可能很快超过 AxonHub 推荐的 10–50 个请求（上限约 100）。若只需要统一会话视图、仍希望子任务可单独分析，请选择「共享根 Thread」，不要选择完整继承 Trace。
- 共享 Thread 和完整继承 Trace 的目的就是让 AxonHub 合并显示多个代理的调用；其界面与统计呈现应按实际 AxonHub 版本验证。

## 源码、许可与回归检查

GPL-3.0-only 许可证全文见 [LICENSE](./LICENSE)。公开 npm 归档（`@onesnowmen/dsh-axonhub-trace-headers@1.0.2`）只携带运行所需 Host/Client、patch、locale、icon、README 与 LICENSE；测试、开发工具、变更记录和历史 `.axplugin` 保留在公开源码仓库，不进入运行包。

测试脚本放在仓库的 `test/` 目录，采用 `.cjs`（包本身是 ESM），并按脚本位置寻找插件源，不依赖工作区外的测试夹具。它们需要当前安装的 DSH 自带 Electron Node 运行时和真实 Schemastery；可用环境变量 `DSH_INSTALL_ROOT` 指定包含 `resources/app.asar` 的安装根目录。下面是在 Windows Git Bash 中从临时目录调用仓库测试的通用形式，`REPO` 替换为你的仓库绝对路径；这样也可避免嵌入式 Electron 的 crashpad 输出在工作区生成 `debug.log`：

```bash
cd /tmp
DSH="/absolute/path/to/DSH/DSH NEXT.exe" # 替换为已安装的 DSH 可执行文件
REPO="/absolute/path/to/dsh-axonhub-trace-headers"
ELECTRON_RUN_AS_NODE=1 "$DSH" "$REPO/test/verify-host.cjs"
ELECTRON_RUN_AS_NODE=1 "$DSH" "$REPO/test/verify-subagents.cjs"
ELECTRON_RUN_AS_NODE=1 "$DSH" "$REPO/test/verify-client.cjs"
```

三个脚本互不依赖，分别覆盖 Host/真实设置 schema/已安装版本兼容性（基线 44 项）、子代理谱系与消息锚点（基线 46 项）、Client 卡片与保存（基线 12 项）。它们不需要模型网络调用。升级 DSH 后先重跑；完整安装关系、事件时序、已验证边界和维护步骤见同目录的 [维护说明](./MAINTENANCE.md)。
