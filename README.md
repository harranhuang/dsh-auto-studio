# dsh-auto-studio

> 基于 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的**文娱行业垂直 Agent 工作台**：把「小说 → 短剧 / 漫剧」的生产，做成一条**有状态、可审阅、可回滚、可交付**的流水线。
>
> 状态：**阶段 0（需求与架构文档完成，代码尚未开始）**。本 README 是项目的唯一入口，后续每次重大决策都要回写这里。

---

## 0. 一句话

不是再做一个"一键直出"的 AI 软件，而是做一个**专业生产工具**：确定性步骤用按钮/表格，创作与例外交给 Agent，中间产物一律结构化落盘，AI 产出先入草稿、作者采纳才进正式稿。

---

## 1. 背景与用户

- **用户**：文娱从业者（小说、短剧、漫剧），不是职业工程师；会用 AI 辅助写软件，但没有从零做过 Agent。
- **痛点**：市面上"一键生成小说/短剧/漫改"的工具大多是 AI 快速拼出来的 workflow，中间产物不可见、人物/设定跨集不一致、改一集要翻十处、失败无法恢复、成本不可控。
- **机会**：DSH 是 MIT 开源、一切皆插件的 Agent 运行时；行业 know-how（流程、判据、资产体系、平台规则）是 AI 替代不了的，正是本项目的护城河。
- **开发/使用环境**：macOS 本机开发；办公室 Windows 电脑通过 GitHub 拉取验证；未来产品面向 Windows 用户（也可跨平台）。

---

## 2. 目标与非目标

### 2.1 目标

1. **全链条**：小说线与短剧/漫剧线共享同一套 IP 资产层（设定/人物/视觉/文风/事实/版本），覆盖从立项到交付。
2. **专业工作台**：侧栏页面 + 看板/表格/卡片，不是聊天框；Agent 负责模糊/创作/例外，UI 负责确定性操作。
3. **质量门**：候选稿 → 审阅 → 采纳；确定性检查（一致性/格式/平台规则/成本）不依赖模型。
4. **可交付**：导出剧本、分镜表、提示词、SRT、剪辑清单、成片素材包。
5. **可维护**：纯 JS/TS + Web，无原生依赖；DSH 版本锁定、跨平台 CI、Windows 验证流程。

### 2.2 非目标（第一版明确不做）

- 不做通用聊天助手；
- 不做"一键直出、不可修改、不可回滚"的生成器；
- 不 fork DSH 内核（不改 agent loop / session 格式 / 协议）；
- 不把生成能力锁死在某一家模型或画布 CLI；
- v0.1 不做多租户/计费/白标安装包。

---

## 3. 产品范围

### 3.1 两条产线

**小说线**：立项/IP 设定 → 世界观 & 人物圣经 → 卷纲/章纲 → 章节草稿（续写/改写/润色）→ 审校 → 候选采纳 → 定稿/版本 → 导出。

**短剧/漫剧线**：立项/题材 → 剧集契约 → 总纲/分集大纲 → 人物/场景/道具资产 → 剧本 → 分镜表 → 关键帧/提示词 → 图像/视频生成 → 配音/字幕/音乐 → 剪辑/合成 → 审片/合规 → 交付。

**共享资产层**：设定、人物卡、视觉圣经、文风圣经、事实库、资产编号、版本/审批、导出器。→ 这是"同一 IP 跨形态"的差异化，也是现有同类项目都没打通的空位。

### 3.2 功能模块（完整清单见 docs/02）

项目与工作台、知识库与设定、小说创作、短剧/漫剧创作、资产体系、生成能力、音频/字幕、剪辑/合成、审阅/合规、导出/交付、协作/权限、数据/观测、集成、设置/管理——共 14 个模块，每项标 P0/P1/P2。

### 3.3 MVP（第一版，10–12 周）

- 3 个页面：项目总览 / 小说工作台 / 短剧工作台（实际为同一工作台的 3 个页签，见 §12.1）；
- 8–10 个工具：项目、文档、章纲、草稿、候选采纳、分镜、导出、一致性检查（实际 25 个，分核心/生成/任务/质量四组，见 §12.1）；
- 1 个 preset（文娱工作台，白名单不挂 shell）+ 3 个技能；
- 1 套数据模型 + 导出（md/csv）；
- 验收标准见 [docs/02-product-blueprint.zh.md → §4](./docs/02-product-blueprint.zh.md#4-mvp第一版做什么建议-1012-周)。

---

## 4. 设计原则（不可妥协）

1. **中间产物是一等公民**：设定、人物卡、分镜表、提示词、资产编号必须结构化落盘，不能只活在聊天里。
2. **生成先入草稿，作者采纳才进正式稿**；一切可回滚。
3. **确定性检查不依赖模型**：一致性、格式、平台规则、成本门禁随时可跑。
4. **UI 负责"点两下出结果"，Agent 负责"模糊/创作/例外"**；两者调同一个业务操作。
5. **单一事实源**：JSON/CSV 是源，Markdown/表格由它渲染，禁止双写。
6. **生成能力可替换**：生成走 provider/工具，编排、回流、预算、门禁才是产品。
7. **先垂直纵切，再扩面**：每个里程碑必须能用一个真实项目端到端演示。

---

## 5. 技术路线：基于 DSH 的"深度二开"边界

本项目**不修改 DSH 内核**，只在官方扩展点上做三层：

| 层级 | 做什么 | 本项目对应 |
|---|---|---|
| **L1 插件/bundle（主战场）** | Host 插件（工具/服务/路由）+ Client 插件（页面/卡片）+ preset + skills | 全部业务功能 |
| **L2 能力替换（少量）** | 按需替换 provider：LLM 路由、任务队列、存储、外部生成/渲染适配器 | 生成适配器、成本/任务 |
| **L4 内核（不碰）** | agent loop、session 格式、协议、沙箱内核 | 明确不做 |
| **L5 产品化（后期）** | profile 模板、插件分发、白标壳、安装包 | v0.3+ |

> 判断标准：交付物是**别人要 `inject` 的包**，不是一堆配置；替换的是 provider，不是改调用方；不 fork 内核。

参考架构拆解（9 个同类项目）见 [docs/01-architecture-teardown.zh.md](./docs/01-architecture-teardown.zh.md)。

---

## 6. 架构与目录规划

### 6.1 产品包结构（先单包，后拆分）

```
packages/
├── ent-bundle/                 # 组合包：package.json(dsh.bundle) + cordis.patch.yml
│   ├── presets/ent.patch.yml   # 文娱 preset
│   ├── index.js                # Host 半：路由 + 工具 + 服务
│   ├── client.js               # Client 半：3 个页面
│   └── skills/                 # 随包技能
├── ent-shared/                 # 类型、schema、IO、检查规则（不依赖 DSH）
├── ent-host/                   # Host 插件（从 bundle 拆出后）
├── ent-client/                 # Client 插件
└── ent-preset/                 # preset 伴生（隔离服务 + 技能托管）
```

第一版建议**单包**（类似 `dsh-plugin-ai-drama` 的形态），跑通后再按 `ent-shared / ent-host / ent-client / ent-preset / ent-bundle` 拆分。

### 6.2 用到的 DSH 能力

`ctx.tools.register/defineTool`（业务动作）、`ctx.connection/webServer`（工作台路由）、`ctx.skills` + `bundledSkillDir`（随包技能）、`ctx.systemPrompt.section`（项目/设定上下文）、`ctx.approval`（生成/定稿/导出审批）、`ctx.jobs`（批量生成/渲染）、`ctx.attachments`（参考图/音频）、`ctx.sessionProjection`（看板进度）、`ctx.agentPresets`（多角色 preset）、Client slots（侧栏页/会话卡片/设置页）、`present`/deliverables（交付卡）。

### 6.3 数据模型（摘要，完整见 docs/02 §5）

```
<工作区>/<项目名>/
  project.json          # 项目元信息、类型、版本
  characters/cards.json # 人物卡（多状态/关系/音色/参考图）
  world/bible.json      # 世界观八要素
  outline/              # 卷纲/章纲/分集大纲
  chapters/             # 小说正文（md）
  episodes/             # 剧本（md/json）
  storyboard/           # 分镜表（json/csv）
  assets/registry.json  # 资产编号/类型/状态/审核
  style/                # 视觉圣经/文风圣经
  runs/                 # 生成/渲染任务与预算账本
  reviews/              # 审校结果（引用证据）
  exports/              # 交付物
```

原则：稳定 ID + revision + hash；临时文件→rename；覆盖前留 history；写路径安全校验；导出只从 final 状态取。

---

## 7. 开发环境（macOS）

> 完整步骤、隔离方案与 Windows 策略见 [docs/03-dev-env-and-windows.zh.md](./docs/03-dev-env-and-windows.zh.md)。

### 7.1 前置条件

- Node.js **≥ 24.9**（本机曾装 v20，需升级）；
- pnpm **11.28.5**（用 corepack 固定）；
- Git ≥ 2.26；
- 可选：一个 DeepSeek API Key（开发实例用）。

### 7.2 隔离原则（不碰日常 DSH）

- 日常 DSH：`/Applications/DeepSeek Harness.app` + `~/.dsh`（app.asar 只读，**不修改**）；
- 开发实例：独立 `DSH_HOME=~/dsh-dev/home` + 独立 profile（本机用 `web`）；
- 产品仓库（本仓库）：`~/dsh-auto-studio`，只放代码/文档，不装 DSH。

### 7.3 当前验证过的开发实例（P0 使用，npm CLI 路线）

> 为什么不用桌面应用内置的 Node：桌面 Electron 是 hardened runtime 签名，加载
> npm 预编译原生模块（`node-addon-require-builtin`）会报
> `different Team IDs`。用**官方 Node 24 + npm CLI** 没有这个限制。

本机已验证（2026-11-13）：

- Node **24.22.3**（官方二进制，走 npmmirror 镜像）
- pnpm **11.28.5**（`pnpm.cjs` + 上面的 Node）
- DSH CLI **0.2.2-rc.2**（pnpm 安装到 `~/dsh-dev/cli`）
- 隔离 home：`~/dsh-dev/home`，profile `web`

一次性安装（换机时照做）：

```bash
mkdir -p ~/dsh-dev
# 1) 官方 Node 24（镜像）
curl -L -o ~/dsh-dev/node24.tar.gz \
  'https://cdn.npmmirror.com/binaries/node/v24.22.3/node-v24.22.3-darwin-arm64.tar.gz'
tar -xzf ~/dsh-dev/node24.tar.gz -C ~/dsh-dev

# 2) pnpm（官方 tarball）
curl -L -o /tmp/pnpm.tgz 'https://registry.npmjs.org/pnpm/-/pnpm-11.28.5.tgz'
mkdir -p ~/dsh-dev/pnpm
tar -xzf /tmp/pnpm.tgz -C ~/dsh-dev/pnpm --strip-components=1

# 3) DSH CLI
mkdir -p ~/dsh-dev/{bin,cli,home,workspace}
printf '{"name":"dsh-dev-cli","private":true,"type":"module"}\n' > ~/dsh-dev/cli/package.json
cd ~/dsh-dev/cli && "$HOME/dsh-dev/node-v24.22.3-darwin-arm64/bin/node" \
  "$HOME/dsh-dev/pnpm/bin/pnpm.cjs" add @deepseek-ai/dsh@0.2.2-rc.2
```

日常开发：

```bash
. scripts/dev-env.sh      # 设置 DSH_HOME / PATH / CLI
scripts/dev-install.sh    # 把 packages/ent-bundle 装进隔离的 web profile
scripts/dev-web.sh        # 打开 http://127.0.0.1:3081（首次会给带 token 的 URL）
```

> 想改 DSH 自身 UI/内核时，仍可用源码 checkout 路线（`git clone` +
> `pnpm install && pnpm run build` + `pnpm run dev:web`）；只做插件开发时 npm CLI 更轻。

红线：不改 `app.asar`；不把开发插件装进 `desktop` profile；不手写 `~/.dsh/profiles/*` 的 `package.json`/patch；开发一定显式设 `DSH_HOME`。

---

## 8. GitHub 工作流（私有仓库）

- **仓库**：[`harranhuang/dsh-auto-studio`](https://github.com/harranhuang/dsh-auto-studio)（**私有**，默认分支 `main`）；
- **协作方式**：本机（Mac）开发提交 → 推送到私有仓库 → 办公室 Windows `git pull` 验证；
- **分支**：`main` 保持可运行；功能分支 `feat/<slug>`、修复 `fix/<slug>`；
- **提交信息**：`type(scope): summary`（type：feat/fix/docs/chore/refactor/test），正文写"为什么"与验证方式；
- **推送前**：`git status` 确认无 `.env`/密钥；`git diff --stat` 自查；Windows 相关改动附验证说明；
- **Windows 验证流程**（办公室电脑）：
  0. 首次使用：用 GitHub Desktop / `gh` / Git Credential Manager 登录同一账号，再 `git clone` 私有仓库；
  1. `git pull` → 进入仓库；
  2. 确认 Node ≥24.9 + pnpm 11.28.5；
  3. 在 Windows 的 DSH 开发实例（源码 clone 或已装 Desktop 的独立 profile）安装/更新 bundle；
  4. 按 `docs/03` 的冒烟清单跑：安装 → 启动 → 中文/长路径读写 → 导出 → 重启恢复；
  5. 把结果（成功/失败、截图、日志）回写 issue 或 commit 说明。
- **CI**：GitHub Actions（`.github/workflows/ci.yml`），Windows 跑 `node scripts/check.mjs`；macOS 由本机同一脚本覆盖（避免私有仓库 macos runner 排队被取消）。

### 8.1 秘密管理（强制）

- **绝不提交**：`.env`、API Key、GitHub token、私钥、含密钥的截图/日志；
- `.gitignore` 已覆盖 `.env*`、`node_modules`、构建产物、日志、系统文件；
- GitHub 认证**不要**把 token 贴到聊天/文档/commit：用 `gh auth login`（浏览器）或 SSH key，凭据只留本机；
- 一旦怀疑泄露：立即在 GitHub 撤销/轮换，并清理 git 历史。

---

## 9. 路线图（执行阶段）

> 2026-11-15 纠偏：旧版路线图与状态日志的 P 编号含义冲突。下表统一为**实际执行阶段**；P8 为下一步。

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0 骨架** | 空 bundle（host + client + patch + preset）+ 3 页占位 + 隔离 dev 实例 | 能安装、侧栏出现、ping 通 |
| **P1 数据模型与工作台** | 项目目录、`project.json`、文档读写、3 页签、preset、3 技能 | 项目可建，文档可读写 |
| **P2 候选稿与导出** | 候选稿独立存储、采纳/历史、小说 md、分镜 CSV | 候选不采纳不进正文；可导出 |
| **P3 编辑·审阅·资产** | 章节编辑器、diff、审校展示、资产库、图像生成、路由鉴权 | 可编辑/对比/采纳；图像可生成 |
| **P4 工具作用域** | 业务工具移入 preset 作用域（`./preset.js`） | 非文娱会话看不到 ent_* 工具 |
| **P5 TTS 配音** | `/audio/speech`、音频资产、成本/预算、工作台播放 | 可生成并播放配音 |
| **P6 生成任务队列** | queued/running/succeeded/failed/cancelled、取消、重试、持久化恢复 | 长任务不阻塞；失败可重试 |
| **P7 质量门** | 确定性一致性检查（人物/分镜字段/镜号）、审校报告、历史回滚 | 3 类问题可检出；章节可回滚 |
| **P8 作用域与视频** | session workspace、视频生成、示例项目、Windows 真机验收、安装说明 | 待定 |

---

## 10. 质量与评测

- **确定性检查**：格式/字段完整性、人物与设定一致性、分镜与剧本对齐、平台规则、成本门禁；
- **评测集**：3–5 个真实项目样板（短篇、长篇前 3 章、1 集短剧、1 集漫剧），每次改动跑：能否完成、返工次数、人工修改比例、token/成本、失败率；
- **人工验收**：给同行看不解释也能上手；
- **回归**：所有确定性规则进测试；生成类用录制/回放，避免每次烧钱。

---

## 11. 风险与合规

| 风险 | 应对 |
|---|---|
| 改编/授权（小说→短剧） | 项目级授权记录 + 导出前确认 |
| AI 生成内容标识 | 导出加标识/元数据，按平台要求 |
| 平台规则（时长/画幅/敏感词） | 规则库 + 检查门禁 |
| 肖像/声音权（TTS 克隆、参考图） | 授权记录 + 审批；默认关闭克隆 |
| 数据安全（剧本/IP） | 本地优先、工作区隔离、不默认上传 session log |
| 成本失控 | 预算/档位/审批/重试上限 |
| DSH 版本 breaking | 锁版本 + `engines.dsh` + 升级回归 |
| 跨平台（Mac→Windows） | 纯 JS/TS、无原生依赖、路径抽象、Windows CI/真机验收 |

---

## 12. 当前状态与下一步

**已完成（P0–P7）**：
- **P0 骨架**：bundle 安装、侧栏入口、隔离 dev 实例；
- **P1 数据模型/工作台**：项目目录、文档读写、3 页签、preset、3 技能；
- **P2 候选稿/导出**：候选稿、采纳/历史、小说 md、分镜 CSV；
- **P3 编辑/审阅/资产**：编辑器、diff、审校展示、资产库、图像生成、路由鉴权；
- **P4 工具作用域**：25 个工具均只在「文娱工作台」preset 注册；
- **P5 TTS 配音**：OpenAI 兼容 `/audio/speech`、音频资产、预算；
- **P6 任务队列**：后台生成、取消/重试、持久化与重启恢复；
- **P7 质量门**：`lib/checks.js` 确定性检查（人物缺失/分镜字段/镜号/剧本缺失等）、`ent_check_consistency`、`reviews/` 报告、`ent_chapter_rollback` 历史回滚、工作台按钮。

**未完成/待办（P8）**：
- session/workspace 作用域（项目根目前为 `ENT_STUDIO_ROOT` / Host cwd）；
- 视频生成（图生视频/分镜批量出片）；
- 示例项目、安装说明/安装包；
- Windows 真机人工验收；
- 审批流不单独做 UI（符合 MVP 明确不做；采纳/导出即人工确认）。

**下一步**：
1. 先做 **P8 作用域与视频**，或先做 **示例项目 + Windows 验收**（取决于你）；
2. 视频/配音/剪辑清单按 [docs/02](./docs/02-product-blueprint.zh.md) 的全链条继续补齐。

### 12.1 偏差与纠偏记录（2026-11-15）

| 偏差 | 处理 |
|---|---|
| 旧路线图 P3=质量门、P4=生成、P5=内测、P6=完整版；实际迭代 P3=编辑/资产、P4=白名单、P5=TTS、P6=任务队列 | 已统一为 P0–P8 执行阶段（§9），旧编号废弃 |
| 确定性检查只有 skill 文本，无代码；MVP 验收 #4 无法通过 | 已补 `lib/checks.js` + `ent_check_consistency` + 报告写 `reviews/` |
| 版本/回滚只有 history 文件，无恢复入口 | 已补 `ent_chapter_history_list` / `ent_chapter_rollback` + 工作台恢复按钮 |
| 3 个页面 → 同一面板 3 个页签 | 接受为设计决定（功能等价，导航更轻），docs/02 已记录 |
| MVP 8–10 工具 → 25 工具 | 分核心/生成/任务/质量四组；全部 preset 作用域，未扩散到其他会话 |
| 生成（图像/TTS/任务）先于质量门完成 | 排期调整；P7 已补质量门，不改变"质量优先"原则 |
| CI 原计划 macOS+Windows → 仅 Windows | macOS 由本机 `check.mjs` 覆盖；避免私有仓库 macos runner 排队取消 |
| session/workspace、视频、示例项目、Windows 验收未完成 | 明确列入 P8，不假装完成 |

---

## 13. 参考

- DSH 仓库：<https://github.com/deepseek-ai/deepseek-harness>
- DSH 文档：<https://deepseek-harness.github.io/deepseek-harness/>
- 架构（无特权内核）：<https://deepseek-harness.github.io/deepseek-harness/reference/index.md>
- 能力 seam：<https://deepseek-harness.github.io/deepseek-harness/reference/capability-seams.md>
- 扩展手册：<https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/extension-cookbook.md>
- 品牌规范：<https://github.com/deepseek-ai/deepseek-harness/blob/master/BRAND_GUIDELINES.zh.md>
- 参考项目：`dsh-plugin-ai-drama`、`dsh-super-novel`、`novelforge-dsh`、`dsh-media-studio`、`dsh-llm-multimodal`、`dsh-video-studio`、`dsh-media-desk`、`dsh-univer-office`、`dsh-super-write`、`dshmarket`（详见 docs/01）
- 文章原文（用户提供）：`万字长文｜DeepSeek Harness 完全指南，打造你的专属工作台.rtf`

---

*本 README 由需求对话整理；重大决策变更时同步更新。*
