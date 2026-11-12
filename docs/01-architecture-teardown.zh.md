# DSH 文娱垂直 Agent 参考架构拆解（9 个项目）

> 研究对象：`dsh-plugin-ai-drama`、`dsh-super-novel`、`novelforge-dsh`、`dsh-media-studio`、`dsh-llm-multimodal`、`dsh-video-studio`、`dsh-media-desk`、`dsh-univer-office`、`dsh-super-write`（另附 `dshmarket`）。
>
> 口径：2026-11-12 从 npm registry / GitHub 拉取当前发布包（`dsh-plugin-ai-drama` 为 GitHub 仓库 zip），解包后读 `package.json`、`cordis.patch.yml`、preset、README 与关键源码。包体量、工具数、路由数来自各自 `package.json` / `README` / 源码注释；厂商可能随版本变化。本文只做只读分析，未安装、未运行任何项目。
>
> 一句话结论：**九个项目全部是"插件层（L1）+ 个别点（Typert/原生依赖/市场分发）"，没有一个改 DSH 内核。** 差异不在"二开层级"，而在"领域建模深度 + 工程质量"。

---

## 0. 一页总览

| 项目 | 形态 | 许可证 | 体量（解包） | Agent 工具 | 宿主路由 | 前端 | 数据层 | 深度 |
|---|---|---|---|---|---|---|---|---|
| `dsh-plugin-ai-drama` 0.16.281 | 短剧工作区 + preset + skills | MIT | 4.0 MB / 86 文件 | 33 个 `drama_*` | 79 条 `/api/ai-drama/*` | 侧栏 + 14 页签 | 工作区 `.aidrama/*.json` + 渲染 `.md` | L1+ |
| `dsh-super-novel` 0.3.1 | 小说工作台 + preset | Apache-2.0 | 4.0 MB / 128 文件 | Host 服务 + Typert RPC | 由 Remote/Typert 提供 | 右侧栏工作台 | 工作区作品文件 + 索引 + 备份 | L1 + L3 |
| `novelforge-dsh` 0.10.0 | 小说工作台 + 独立 Studio | MIT | 1.5 MB / 92 文件 | 27+ 个 `novel_*` | 同源 `/novelforge-api` | 侧栏面板 + 12 页 Studio | SQLite（`node:sqlite`） | L1 |
| `dsh-media-studio` 0.3.1 | 多项目无限画布 | Apache-2.0 | 1.2 MB / 14 文件 | 25 个（13 `canvas_*` + 12 `media_studio_*`） | `/api/media-studio/*` + SSE | React 画布（@xyflow） | `projects.json` + 项目目录 + 资产 | L1（重前端） |
| `dsh-llm-multimodal` 0.5.0 | 生成工具箱 | MIT | 0.29 MB / 10 文件 | 6 个（text/image/video/vision/tts/music） | 设置页 | 设置卡片 | 复用 `llm-pi-ai` 配置 | L1 |
| `dsh-video-studio` 0.4.3 | 视频/漫剧成片流水线 | MIT | 0.17 MB / 16 文件 | 4 个（scan/frames/build/cover） | 面板预览路由 | 服务端面板 | 素材目录 + 渲染产物 | L1 |
| `dsh-media-desk` 2.7.0 | 自媒体内容工作台 | MIT | 3.6 MB / 49 文件 | 无 Agent 工具（自带对话） | `/media-desk/*` | 侧栏 5 页 | 自管 store + assets | L1（App 型） |
| `dsh-univer-office` 0.4.0 | Office 编辑器 + 审阅 | Apache-2.0 | 156 MB / 367 文件 | 14 个 `univer_*` | 自带 Gateway/Viewer 路由 | 会话卡片 + 浮窗 | `.univer` 文件 + worktree | L1（重原生） |
| `dsh-super-write` 0.0.1 | 小说写作 P0 预览 | Apache-2.0 | 1.0 MB / 29 文件 | Host 服务 + Typert RPC | Remote | 右侧栏 | 预设目录（暂不存正文） | L1 |
| *`dshmarket` 1.73.19* | 插件市场 | MIT | 3.2 MB / 126 文件 | 市场工具 | 市场路由 | 插件页 | profile `state.json` | L1 + L5 |

---

## 1. 统一骨架：一个"工作台插件"由什么组成

九个项目里，凡是带 UI 的，几乎都是同一个骨架：

```
npm 包
├── package.json            # dsh.bundle.patch +（可选）dsh.client
├── cordis.patch.yml        # 往 profile 里 insert 一行（少数有多个 patch）
├── index.js / lib/index.js # Host 半：注册服务、工具、HTTP 路由
├── client.js / lib/client.js # Client 半：侧栏页 / 会话卡片 / 设置页（React）
├── presets/*.yml           #（可选）Agent preset：人设 + 工具组合
├── skills/*/SKILL.md       #（可选）随包技能
└── locale/*.json           #（可选）插件展示元信息与 i18n
```

- **Host 半**用 `export const name/inject` + `apply(ctx)`；需要 HTTP 时拿 `connection`（Fetch 路由注册表）或 `webServer` 注册路由；需要工具时 `ctx.tools.register(defineTool(...))`。
- **Client 半**在 `dsh.client` 里声明 `platform: "web"` 和 `inject` 依赖的客户端包，通过 `ctx.slots.register/inject` 往侧栏、会话、设置页挂 React 组件。
- **Patch 本身极简**：多数项目只有 3–5 行 `- insert: [{ id, name }]`，真正的复杂度全在代码与数据模型里。

> 结论：**"工作台"不是 DSH 的某种特殊模式，就是一个 bundle。** 你在 X 文章里看到的 7 款工作台、以及本文的 9 个项目，形态完全同源。

---

## 2. 反复出现的 8 个架构模式

### M1 侧栏工作台 + 宿主路由（最主流）
`ai-drama`、`novelforge`、`media-studio`、`media-desk` 都用这个模式：
- Client 侧栏注册一个页面；页面不直接读文件，而是请求 Host 的 HTTP 路由（`/api/ai-drama/*`、`/novelforge-api`、`/api/media-studio/*`、`/media-desk/*`）。
- Host 负责文件、SQLite、模型调用、生成编排。**权限、审计、锁都在 Host 半统一做**。
- 优点：UI 与数据解耦，未来换前端/多端容易；缺点：路由契约要自己维护（`ai-drama` 有 79 条）。

### M2 会话内嵌审阅卡片 / 浮窗
`univer-office` 是代表：Agent 修改先进入隔离草稿 → 会话里出现可折叠/全屏的审阅卡片 → 用户确认/放弃。核心是 **draft / worktree / 语义对比 / 审阅动作**，UI 挂在会话节点与右侧栏上。

### M3 Host-only 工具 + 简单页面
`video-studio`：4 个工具 + 一个服务端渲染的预览面板，没有 Client bundle；靠宿主路由把时间轴/成片预览给用户看。适合"重计算、轻交互"的场景。

### M4 纯工具插件
`llm-multimodal`：只注册 6 个生成工具 + 设置页，把"模型能力"变成"可调用工具"。**适合你接图像/视频/TTS 时直接复用这套抽象**。

### M5 preset 隔离服务 = 工具白名单
`ai-drama` 的做法值得抄：
- `presets/drama.patch.yml` 里挂一个隔离服务行 `isolate: { dramaMode: true }`；
- 伴生入口 `preset.js` 提供 `dramaMode` 服务 + 托管技能 provider；
- 主插件在 `agent/created` 时判断该 Agent 是否处于 `dramaMode`，**只在"短剧模式"会话注册 `drama_*` 工具**，切走自动回收。
- 结果：普通会话看不到业务工具，工具面干净、上下文省 token。

### M6 候选稿 → 作者采纳（质量门）
`super-novel` 最完整：生成先落**候选**，与正文分离；作者查看差异、采纳后才更新正式稿；保存有版本/哈希/冲突保护，外部改稿时保留两份；跨章审校要求引用原文证据；"通过"必须所有维度完成。
`novelforge` 用 `ctx.approval` + 人工定稿；`univer-office` 用 worktree 草稿 + 确认/放弃。
**这是文娱产品的核心差异点：不是"一键生成"，而是"可审、可退、可回滚"。**

### M7 软服务 + 跨插件协作
`media-studio` 通过 `ctx.reflect.provide('mediaStudio', ...)` 发布一个软服务；`llm-multimodal` 用 `ctx.get('mediaStudio')` 读取它，把生成产物直接写进活跃项目。两个插件可以独立安装，缺失时各自回退。
**含义：一个产品可以拆成"生成工具箱 + 编排画布 + 预览"三个可独立安装的 bundle，而不是一个巨包。**

### M8 分发：npm / GitHub / 插件索引
`dshmarket` 证明分发层本身也是插件：市场页 + 索引源 + 一键安装 + 热禁用 + 更新 API。目录数据来自 `awesome-dsh-plugin` 精选列表（4200+ 插件，README 口径），同一份目录也是 format-1 插件索引。

---

## 3. 逐项目拆解

### 3.1 `dsh-plugin-ai-drama` —— 最完整的"短剧全流程"参考

**身份**：0.16.281，MIT，GitHub 安装（npm 未发布），纯 JavaScript、无构建步骤，作者明确"个人免费、企业定制另谈"。

**体量**：86 文件 / 4.0 MB；`client.js` 1.9 MB；`lib/` 48 个模块；`skills/` 19 个；`presets/rules/*.json` 判据规则。

**结构**：
- `package.json`: `dsh.bundle.patch` 是**数组** `["./cordis.patch.yml", "./presets/drama.patch.yml"]`；`dsh.client.inject` = layout + sidebar；导出 `./preset`。
- Host 半 `index.js`：`inject = ['connection']`，注册 79 条精确 POST 路由 `/api/ai-drama/<method>`；业务在 `lib/`。
- 工具 `lib/tools.js`：33 个 `drama_*`，**只在 `dramaMode` 预设会话注册**；统一失败契约 `{ ok:false, code, reason, next }`（12 类失败码）。
- 预设伴生 `preset.js`：`inject=['skills','aiDramaHost']`；`ctx.provide('dramaMode')`；用 `skill-filesystem` 的 `bundledSkillDir` 托管 19 个技能，支持 `disabled/active` 配置与 invalidate。
- 数据：工作区 `AI短剧/<剧名>/`，机读源 `.aidrama/*.json`，`.md` 由 JSON 渲染（单一事实源）；原子写 + `history/` + 审计 + 备份/恢复。
- 生成：不内建生成能力，适配外部画布 CLI（LibTV 主选、NeoWoW 备选），做编排/回流/预算/门禁；成本档位 + 三级预算闸门 + 两阶段批量（plan→submit→collect）。
- 质量：判据规则 JSON 单一源（judges/thresholds/lexicon/assets），默认 WARN 不阻断；资产多轮审核状态机；导出仅 final 带最终提示词。
- 安全：写路径负例矩阵（`..`/绝对项目外/UNC/设备路径/编码穿越/保留名/symlink 全拒）；`media-read`/`media-upload` 只读/上传通道；远端产物入库禁私网、重定向 ≤5 跳、≤64MB。

**跨平台**：Win32 路径大小写归一；LibTV 默认 `~/.libtv/libtv.exe`、可用 `LIBTV_CLI_PATH` 覆盖（默认偏 Windows）；纯 JS 无原生依赖。

**可借鉴**：多 patch bundle、preset 隔离服务做工具白名单、技能托管 provider、单一事实源 + 原子写、失败码契约、预算/批量编排、判据规则外置。
**不要抄**：把 79 条路由塞进单文件（`store.js` 261 KB、`tools.js` 153 KB）；生成后端硬编码到某家画布 CLI。

### 3.2 `dsh-super-novel` —— 最工程化的"作者采纳"流水线

**身份**：0.3.1，Apache-2.0，npm；128 文件 / 4.0 MB；Host 入口 96 KB + Typert 生成产物 0.41 MB + Client 1.72 MB + 文档 0.86 MB。

**结构**（来自包内 `docs/architecture.md`）：
- `cordis.patch.yml` 只插入插件行；**不覆盖**宿主 preset 配置。
- Host 服务通过 **Remote/Typert RPC**（`./typert`、`./remote`、`./client/typert`）暴露启用、作品、章节操作。
- 生成候选：`ProposalStore` 持久候选、过期检查、采纳/拒绝；正文保存有版本/哈希/幂等/中断恢复；外部冲突保留两份稿。
- 草稿：浏览器 IndexedDB + Host 磁盘草稿（分支、单调序号、哈希、回滚）；保存先写恢复记录再替换正文，最后发布完成记录。
- 审校：单章 + 跨章（2–20 章，输入上限 256 KiB），要求引用至少两章原文并校验版本/哈希/UTF-16 边界。
- 事实/伏笔/知情范围/文风授权：都是"候选 → 作者采纳"的账本。
- 备份：每书快照屏障 + tar/gzip + 逐文件 SHA-256 + 预览/恢复。
- 预设：`presets/dsh-super-novel/`，Host 0.2 直接注册插件自有 preset，0.1 走文件安装；两者都不改默认模式。

**跨平台**：Windows 目录 fsync 跳过、`EACCES/EBUSY/EPERM` 重试 8 次；文档明确"Windows/Linux 实机未验证"（0.3.1 时点）。Node ≥24.9（宿主）。

**可借鉴**：候选/采纳/冲突恢复协议；保存的 pending/receipt 幂等模式；跨章审校的引用证据；备份/恢复；Typert RPC 的 Host↔Client 类型安全通道；"不覆盖宿主 preset 配置"的纪律。
**风险**：Typert 代码生成增加构建复杂度；对 DSH 0.1/0.2 双版本兼容的代码会越来越重。

### 3.3 `novelforge-dsh` —— 分层最干净的"知识库型"小说工作台

**身份**：0.10.0，MIT；92 文件 / 1.46 MB；27+ 个 `novel_*` 工具；12 页 Studio + DSH 内嵌面板。

**结构**：
- 分层边界（README 原文）：`domain` / `database` / `retrieval` / `workflow` / `server` **不依赖 DSH**；只有 `dsh-plugin` 依赖 `ctx.tools`、`ctx.approval`。
- 数据：SQLite；0.2.1 起用 Node 内置 `node:sqlite` **零原生依赖**（历史版本依赖 `better-sqlite3`，有 Windows 预编译/镜像坑，README 有记录）。
- 面板：默认走 DSH 同源路由（不再起第二个进程），完整 12 页 Studio 同源打开；前端只走 REST，永不直接读写 SQLite。
- 工具：`novel_create_project` / `novel_plan_outline` / `novel_write_draft` / `novel_review_chapter` / `novel_apply_change` / `novel_compare_revisions` / `novel_rollback_chapter` / `novel_search` / `novel_export_markdown` 等 27+ 个；`inject=['tools','approval']`。
- 审查：多维度审查 + 人工确认定稿；DSH 工具路径**永远**要求先审查。

**跨平台**：`node:sqlite` 要求 Node ≥22.5（宿主 24.9 满足）；`dist/server/index.js` 有 `win32/darwin/xdg-open` 分支；历史 `better-sqlite3` 的 Windows 镜像问题有文档。

**可借鉴**：**把领域层与 DSH 解耦**（未来可做 CLI/独立 Web/SaaS）；无原生依赖的 SQLite 选择；审批式定稿；同源面板而非另起端口。
**风险**：27+ 个工具对模型上下文是负担（需要工具分组/白名单）；面板与 Studio 双前端维护成本。

### 3.4 `dsh-media-studio` —— 漫剧/微电影的"画布 + 资产"参考

**身份**：0.3.1，Apache-2.0；14 文件 / 1.18 MB（`client.js` 0.82 MB + `index.js` 0.24 MB）；25 个工具。

**结构**：
- `dsh.bundle.patch` + `dsh.client`；config：`workspaceRoot: "~/.media-studio"`、`mediaRoots: ["~/Movies"]`、`defaultCanvasId`、`trashEnabled` 等（Schemastery 校验，`~` 自动展开）。
- Host：注册 13 个 `canvas_*`（图快照/批量写/自动整理/节点重生成/CRUD/分区）+ 12 个 `media_studio_*`（项目/素材库/全局搜索）；REST/SSE 全在 `/api/media-studio/*`；单条 SSE 复用（后台化暂停、重连拉快照）。
- Client：无限画布（@xyflow/react）+ 小地图/撤销/灯箱；项目注册表 `projects.json`；每项目 `assets/`；跨项目软引用（`data.assetRef`，不复制文件）；⌘K 全局搜索。
- 跨插件：`ctx.reflect.provide('mediaStudio', ...)` 软服务，`llm-multimodal` 用 `ctx.get` 读取，把生成产物写进活跃项目；缺失时回退。
- 跨平台：README 声称纯 ESM、无原生代码；但源码会用 `ffmpeg`（可选，视频首帧/封面，缺失时优雅降级），并含 macOS `launchctl`/`open` 与 win32 分支。

**可借鉴**：项目 → 画布/分区 → 节点 → 资产 → 软引用 的数据模型；SSE 单连接纪律；软服务拆包；性能契约（写入去抖、批量、缓存）写进测试。
**不要抄**：把画布/项目/资产/搜索全塞进一个 24 万行级别的 `index.js`（后续难维护）；`~` 路径扩展自己实现（用统一工具函数）。

### 3.5 `dsh-llm-multimodal` —— 生成能力的"工具箱"抽象

**身份**：0.5.0，MIT；10 文件 / 0.29 MB；6 个工具。

**结构**：
- `inject = ['tools','credentials','settings','llm','webServer']`。
- `generate_text` 走 `llm` 服务；`generate_image`/`generate_video`/`generate_vision`/`generate_tts`/`generate_music` 走 **OpenAI 兼容 HTTP**（`/images/generations`、`/videos/generations`、`/chat/completions`、`/audio/speech`）。
- 模型从现有 `llm-pi-ai` 设置命名空间**自动发现**（id 关键词分类），再从 `llm-multimodal` 设置页做"能力纠正/固定选择"；`apiProtocol` 非 openai 会明确报错。
- `volatile()` 设置字段：用户拥有的值不会被 profile patch 覆盖（DSH 0.2.x 设置镜像）。

**可借鉴**：生成工具的统一结果 schema（`{success,url,model,bytes,latencyMs,...}`）+ `output.render` 纯函数；能力发现/纠正的分层证据；把"生成"独立成工具箱，交给编排插件写回项目。
**风险**：视频/音乐各家协议差异大，OpenAI 兼容只是最小公分母；`llm-pi-ai` 版本变化会影响能力发现。

### 3.6 `dsh-video-studio` —— Host-only 的"成片流水线"

**身份**：0.4.3，MIT；16 文件 / 0.17 MB；4 个工具；**仅 Windows**（README/描述明确，需自装 ffmpeg）。

**结构**：
- Host 半 `dsh/index.js`：`inject=['tools']`；4 个工具 `video_scan` / `video_frames` / `video_build` / `video_cover`；用 `node:child_process` 直调 ffmpeg（**避开**宿主 `subprocess` 服务的历史 bug），输出重定向到文件避免管道 EPERM。
- 面板：`panel.js` 注册宿主路由 + 服务端渲染预览页；`ffmpeg.js` 自动探测 PATH/常见安装位置（`DSH_FFMPEG_PATH` / `FFMPEG_PATH`）。
- 技能：启动时把包内 `skills/` 同步到 `$DSH_HOME/skills`。
- **"先问再做"门禁**：真渲染必须带 `brief`（用途、问答记录、confirmed/skipped），否则拒绝；`planOnly` 不受限。
- 关键 Cordis 教训（源码注释）：**读取未在 `inject` 声明的服务属性会抛异常**；`ctx.webServer` 属性访问曾导致整个插件激活失败；必须 `ctx.inject(['webServer'], ...)` 后用 `sctx.get('webServer')`，并整段 try/catch。

**可借鉴**：工具层"先问后做"门禁；ffmpeg 二进制探测/配置；平台化工具的可选面板；错误不阻塞主插件激活。
**风险**：Windows-only 与外部 ffmpeg 依赖；Host-only 页面的主题/交互一致性不如 Client 插件。

### 3.7 `dsh-media-desk` —— "App 型工作台"（自带对话）

**身份**：2.7.0，MIT；49 文件 / 3.62 MB；无 Agent 工具；`engines.dsh >=0.2.1-rc.5 <0.3.0`；Node ≥20。

**结构**：
- Host 半 `src/host.js`：注册 `/media-desk/*` 路由；**自带 `chatTurn`**：用 `ctx.llm` 调模型 → `extractJson` 得 ops/reply → 应用到 store（撤销位只记真正改数据的步骤）→ 失败时用 `localIntent` 本地规则兜底。
- 领域：`store.js`（自管状态）、`produce.js`（成稿/修订）、`images.js`/`image-tool.js`（生图）、`monid.js`（平台账号/发布）、`export.js`（导出目录，`~/` 展开）、`seed.js`（示例数据，多语言）。
- Client：`dist/client.js` 0.25 MB，侧栏 5 页（灵感/内容/排期/复盘/风格）。
- 跨平台：`open/explorer/xdg-open`；`~/` 展开；win32 路径处理。
- 风险：`engines.dsh` 限定到 0.2.x；自带对话与主会话并行，存在"两套上下文"的产品问题；平台发布适配（monid）可能依赖第三方。

**可借鉴**：示例数据 + 优雅降级（没生图 Key 也能用）；路由/领域/UI 分层；撤销位设计；本地规则兜底。
**不要抄**：把对话逻辑内嵌进工作台（除非你确实要"工作台自带助手"的形态）。

### 3.8 `dsh-univer-office` —— 最重的"编辑器 + 审阅"参考

**身份**：0.4.0，Apache-2.0（DreamNum/Univer 团队）；156 MB / 367 文件；14 个 `univer_*` 工具；Client 注入 7 个 UI 包。

**结构**：
- `dsh.bundle.patch` + `dsh.client`；内置 Univer SDK、collaboration Gateway、Viewer；依赖含 `puppeteer-core`、`@puppeteer/browsers`、`@univerjs-pro/engine-formula-rust-binding`、`@univerjs-pro/exchange-node-binding`（**原生 Rust binding**）。
- 能力：Sheet/Doc/Slide/Base/Board 的创建/编辑/校验/导入/导出；隔离草稿 worktree；实时预览；并排语义比较；确认/放弃；文件树按需预览；会话审阅卡片；PDF/PNG 校验。
- 版本要求：README 明列支持 DSH `0.1.5-rc.3`、`0.1.7-rc.1`、`0.2.0-rc.1`、`0.2.1-rc.3` —— **不包含 0.2.2**，升级前必须验证。

**可借鉴**：草稿/worktree/语义对比/审阅动作的完整交互；"实时预览窗口 + 会话审阅卡片 + 文件树预览"三入口；把重编辑器作为 bundle 内的自带 Web 资产。
**不要抄**：原生 Rust binding + puppeteer 的依赖组合（跨平台/安装体积/Windows 兼容都是坑），除非你有专职打包团队。

### 3.9 `dsh-super-write` —— P0 预览版，作为"演进对照"

**身份**：0.0.1，Apache-2.0；29 文件 / 1.0 MB；`preset` + 右侧栏；无章节管理/存储/审校（README 明说）；依赖 Typert 生成产物；开发需相邻的 harness 构建。

**价值**：展示了同作者的"最小可用形态"：`cordis.patch.yml` + `preset` 目录（`preset.yml` + `agent.cordis.yml` + 归属记录）+ 右侧栏 + 显式启用；它后来演进为 `dsh-super-novel`。**做 MVP 时可以把它当作"第一版应该长什么样"的参照，而不是直接抄代码。**

### 3.10 附：`dshmarket` —— 分发层的参考

- 市场插件：Host 路由 + Client 页签 + 安装器（复用 pnpm）；`state.json` 存收藏/分组/备注；热禁用写 `cordis.patch.yml` 的 `disabled` 行；更新 API v1；诊断/加载顺序/备份/恢复/重启恢复。
- 目录数据来自 `awesome-dsh-plugin` 精选列表（README：4200+ 插件），同一份目录也是 format-1 索引。
- 对你的意义：**做垂直产品不一定要自建市场，但可以把 bundle 发布到 npm + 现有目录**；如果做白标 SaaS，市场/更新/回滚这些能力可以借鉴其交互。

---

## 4. 横向对比与"借鉴矩阵"

| 你要解决的问题 | 首选参考 | 次选 | 说明 |
|---|---|---|---|
| 全流程工作区（短剧） | `ai-drama` | `super-novel` | 立项/大纲/人物/剧本/分镜/资产/导出 + preset + skills |
| 写作"作者采纳"质量门 | `super-novel` | `novelforge` | 候选/采纳/冲突/备份/跨章审校 |
| 领域层解耦、未来做 SaaS | `novelforge` | — | domain/db/server 不依赖 DSH |
| 漫剧/微电影画布与资产 | `media-studio` | `ai-drama` 资产体系 | 项目→画布→节点→资产→软引用 |
| 生成工具抽象（图/视频/语音） | `llm-multimodal` | `univer-office` 的审阅 | 6 类生成 + 能力发现 |
| 成片渲染 | `video-studio` | `ai-drama` 生成编排 | ffmpeg + brief 门禁 |
| 审阅/对比/采纳交互 | `univer-office` | `super-novel` | 草稿 worktree + 并排比较 |
| 分发/市场 | `dshmarket` | 插件索引 | 4200+ 目录、热禁用、更新 API |
| 最小 MVP 形态 | `super-write` | `media-studio` preset | 先 preset + 侧栏 + 显式启用 |
| 工具白名单/预设隔离 | `ai-drama` | — | `isolate` + `agent/created` 判定 |

---

## 5. 跨平台兼容性矩阵（macOS 开发 → Windows 使用）

| 项目 | 原生依赖 | 平台分支 | Windows 风险评级 | 说明 |
|---|---|---|---|---|
| `ai-drama` | 无 | win32 路径大小写；LibTV 默认 .exe | 中 | 纯 JS；生成后端 CLI 需按平台准备 |
| `super-novel` | 无 | Windows 文件重试/跳过目录 fsync | 中 | 作者自述 Windows/Linux 未充分验证 |
| `novelforge` | 无（`node:sqlite`） | `win32/darwin/xdg-open` | 低 | 历史 `better-sqlite3` 有 Windows 镜像坑 |
| `media-studio` | 无（ffmpeg 可选） | launchctl/open/win32 分支 | 中 | 画布/SSE 跨平台；ffmpeg 需自备 |
| `llm-multimodal` | 无 | — | 低 | 纯 HTTP；注意本地网关/模型服务地址 |
| `video-studio` | 外部 ffmpeg | win32 二进制约 | **高（仅 Windows）** | 反向：macOS 不可用 |
| `media-desk` | 无 | open/explorer/xdg-open | 低 | `engines.dsh` 限 0.2.x |
| `univer-office` | **Rust binding + puppeteer** | 多平台分支 | **高** | 156 MB、原生 binding、版本仅到 0.2.1-rc.3 |
| `super-write` | 无 | — | 低 | P0 预览，功能不全 |

**给你的规则**：
1. 你的产品核心（工作台、工具、数据、编排）全部用**纯 JS/TS + Web 前端**，不引入原生模块；
2. 外部工具（ffmpeg、LibTV 等）做成**可选适配器 + 运行时探测**，缺失时降级；
3. 路径统一 `node:path` + `os.homedir()`，**不要硬编码 `~/`、`/`、盘符**；
4. 文件写用"临时文件 → rename"，Windows 上补 `EACCES/EBUSY/EPERM` 重试；
5. 壳/安装包（Electron/NSIS）与签名更新单独排期，用 Windows CI；
6. 从第一天就在 Windows VM 上跑冒烟（Node 24、pnpm、ffmpeg、中文路径、长路径）。

---

## 6. 版本与"坑"清单（来自源码/README）

1. **persona 模板变量**：`ai-drama` 注释记录，DSH 0.2.1 起 persona 严格解析变量；只用 `provider`/`model` 等保守变量，别用 `cwd` 等段落局部变量。
2. **Cordis 服务读取**：`video-studio` 注释记录，未 `inject` 的服务属性访问会**抛异常**，可导致整个插件激活失败；用 `ctx.inject` + `.get()`，并 try/catch 保护可选路由。
3. **预设安装方式迭代**：`super-novel` 同时支持 0.1（写用户 preset 目录）与 0.2（插件注册 preset）；`super-write` 只写第一个 `trust: user` 根。做跨版本时要做能力探测，别硬编码。
4. **原生依赖**：`univer-office` 的 Rust binding/puppeteer、历史 `better-sqlite3` 的 Windows 预编译，都是安装/升级事故源；能用 `node:sqlite` 就用。
5. **SSE/连接数**：`media-studio` 明确 HTTP/1.1 每主机 6 连接限制，必须单条 SSE 复用。
6. **引擎范围**：每个包用 `engines.dsh` 限定；`media-desk` 限 `<0.3.0`，`univer-office` 只到 `0.2.1-rc.3`；升级 DSH 前先跑兼容矩阵。
7. **工具数量与上下文**：28/33 个工具会显著占用 schema；用 preset 白名单/工具分组/渐进披露（DSH 有 `tools.restrict` 与 PTC mode）。
8. **单文件巨型化**：`ai-drama/store.js` 261 KB、`tools.js` 153 KB，`media-studio/index.js` 24 万字节级；可维护性差，别学。

---

## 7. 对你产品的直接结论

1. **从 `ai-drama` 学"全流程骨架"**（工作区 + 14 页签 + 33 工具 + 19 技能 + preset 白名单 + 判据/预算/审核）。
2. **从 `super-novel` 学"质量门"**（候选/采纳/冲突/备份/跨章审校）；这是"AI 搓的软件"和"可交付产品"的分界。
3. **从 `novelforge` 学"分层"**（领域层不依赖 DSH，未来 SaaS/CLI 可复用）。
4. **从 `media-studio` 学"资产一致性"**（项目→画布→资产→软引用）。
5. **从 `llm-multimodal` / `video-studio` 学"生成与渲染"**（工具抽象 + 能力探测 + brief 门禁）。
6. **不要**做：单包巨文件、原生依赖、把生成硬编码到一家 CLI、无审阅的一键直出、无版本兼容策略。
7. **你的差异化**：小说 + 短剧/漫剧"同一 IP 跨形态"的资产/设定/版本一致性——这是现有项目都没打通的（它们各自只做小说或短剧）。

---

## 附：本次拆解的原始材料位置（本机临时目录，可删）

```
/tmp/dsh-research/pkgs/<项目名>/     # 解包后的 npm/GitHub 包
/tmp/dsh-research/tarballs/          # 原始 tarball
/tmp/dsh-research/fingerprint.py     # 批量结构指纹脚本
```

> 注意：以上是分析用临时副本，不属于你的产品仓库。
