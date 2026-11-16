# 橙果AI P0 实施记录

> 开始日期：2026-11-16  
> 完成日期：2026-11-16  
> 当前状态：已完成并通过 Windows 桌面真机验收  
> 规范来源：根 `README.md`；本文件记录实现与验收证据。

## 1. 已完成

### 1.1 接管与基线

- 旧仓库被明确标记为 prototype，不再沿旧 P0–P8 继续堆媒体和质量门功能；
- DSH 基线锁定为 `dsh-v0.2.2-rc.3`；
- 不可变 commit：`38a6a5c965aa99ab525161efb7cc5cf1fe62fced`；
- 已获取官方 tag 的完整源码快照，ZIP SHA-256 为 `c7430c7b3d2dc7f70a50f28d37b00a8a24105f7d5821ae678622e8f6d2ee741c`；
- 产品仓库不复制整套上游源码，使用独立源码工作树 + 可重复补丁；
- 新增 `scripts/apply-upstream-brand.mjs`：Git 工作树校验精确 commit，官方源码 ZIP 解压树校验固定 SHA-256 后才允许打补丁。
- 已在校验通过的解压源码树应用完整的 P0 发行层补丁：网页/PWA 标题、产品名、独立协议、独立 App ID、安装包文件名、关于页署名、桌面菜单、安装器多语言、应用分类和麦克风权限文案；
- 新增确定性的橙果临时品牌图标，覆盖 Windows/macOS/PWA/favicon/tray 资产；源 SVG 和各尺寸位图由产品仓库保存，白标脚本可重复复制到锁定的上游树。

### 1.2 产品契约

`packages/ent-bundle/product.js` 统一定义：

- 产品名“橙果AI”；
- “基于 DeepSeek Harness 构建”；
- 上游 tag 与 commit；
- 默认 `managed`、例外 `customer` 的网关规则；
- Tokence 上游 `https://api.tokence.co`；
- 官方技能目录及当前开放阶段。

该文件只允许公开产品配置，禁止保存 API Key、签名证书和管理员秘密。

### 1.3 项目作用域

- 新建项目默认 `gatewayMode: managed`；
- 新建项目带显式空绑定，不用假数据冒充 workspace/session；
- `active-project.json` 保存桌面工作台与 Agent 共用的当前项目；
- 项目可持久化真实 `workspaceId / workspacePath / sessionId / boundAt`；
- Client 直接订阅 DSH `sessions` 与 `workspaces` Controller：通过宿主持有的 `mainView` 会话定位当前 Session 及所属 Workspace，自动写回项目；未知时保持未绑定，不读取自造占位值；
- 重启后可从 Host 数据恢复当前项目，不依赖浏览器 `localStorage`。

### 1.4 Agent 与技能收敛

- 当前 preset 改名为“橙果AI”；
- P0 只注册小说、项目、候选审阅和一致性检查工具；
- 图像、TTS、任务队列和分镜导出工具不进入 P0 Agent 工具上下文；
- 只同步 `novel-chapter` 与 `consistency-check` 两个当前可用技能；
- 修复旧小说技能“先覆盖正式稿、再保存候选”的矛盾；
- 生成内容必须先进入候选区，只有用户明确采纳后才能写入正式章节；
- 通用 `ent_doc_save` 在当前阶段不能写正式章节。

### 1.5 工作台骨架

- 产品入口显示“橙果AI”；
- 使用低饱和暖橙、纸张感中性色和编辑型排版；
- 左侧：主导航、真实小说项目列表、新建小说；
- 中央：项目驾驶舱、小说创作、官方技能目录；
- 右侧：托管服务真实状态、项目网关模式、workspace/session 绑定和阶段边界；
- 小说界面不路由、不展示旧图像、TTS 和 AI 漫剧组件；
- 未配置 `CHENGGUO_CLOUD_BASE_URL` 时显示“服务未连接”。

## 2. 自动校验证据

使用项目要求的 Node `v24.9.0` 运行 `scripts/check.mjs` 与 `scripts/verify-product.mjs`，全部通过。当前覆盖：

- JS 语法与 JSON 解析；
- 产品名、署名、上游 commit 和网关契约；
- P0 工具 allowlist 与正式章节写入保护；
- 项目创建、当前项目持久化、workspace/session 绑定；
- 候选稿、采纳、历史、回滚、导出与一致性检查；
- 图像/TTS/任务旧模块只通过本地 mock 做回归，未调用真实供应商。

### 2.1 Web 宿主可视化 smoke（2026-11-16）

由于应用内浏览器的本机信任桥不可用，改用隔离的 Playwright CLI 浏览器访问本地 DSH Web 宿主；这不是桌面壳验收，也没有绕过任何安全机制。

已通过：

- 打开“橙果AI”入口并读取真实项目数据；
- 创建“P0验收小说”，项目数由 1 变为 2；
- 打开小说工作台，确认候选稿先审后采纳的空状态；
- 打开官方技能页，确认两个技能“已内置”、AI 漫剧分镜“后续开放”；
- 未配置云端时始终显示“服务未连接”和“橙果AI托管”；
- 重启 DSH Host 后重新进入工作台，活动项目仍为“P0验收小说”。
- 外层侧栏品牌已替换为“橙果AI”，通用插件、自动化、设置、自定义模型和 Agent preset 入口已隐藏；
- DeepSeek 登录/API Key 引导不再出现，Host 启动后未再请求 DeepSeek 模型列表；
- 已从 DSH 宿主自动绑定真实 Workspace `afdabb84-6384-446a-a113-bf64750eb8d5`、路径与 Session `session-6bb4c17c-c9ff-4870-a805-83ce3059662f`，并验证写入项目文件；
- 最新一轮浏览器控制台为 0 error、0 warning。

截图证据：

- `output/playwright/p0-dashboard-after-restart.png`
- `output/playwright/p0-official-skills.png`
- `output/playwright/p0-dashboard-isolated.png`

当前 Web smoke 已关闭此前发现的以下问题：

- 外层壳品牌、无关通用入口、DeepSeek 登录引导、模型列表外呼与 workspace/session 自动绑定均已修复；
- 锁定上游源码已完成全量客户端与 Web 生产构建，浏览器标题、PWA 名称和默认产品 profile 均为“橙果AI”。

### 2.2 Windows 桌面真机 smoke（2026-11-16）

使用锁定的上游源码与 Node `v24.9.0` 完成客户端、Web 生产包、桌面主进程和 welcome bundle 构建，并将产品 bundle 注入默认 desktop profile。验收使用隔离的桌面开发数据目录，不读取用户现有 DSH 数据。

已通过：

- Windows 原生窗口标题为“橙果AI”，应用内容、菜单、图标和署名使用橙果AI品牌；
- 原生 DeepSeek 欢迎/登录/API Key 引导不再出现，直接进入 DSH 工作区；
- 在真实桌面壳创建“桌面P0验收小说”，项目 ID 为 `p-428c4ef2`；
- 项目自动绑定真实 Workspace `ce7d9fa6-6092-4852-81af-c7612d7c248b` 与 Session `session-a136a067-1568-4225-b38d-28c4af8bd2ad`；
- 项目驾驶舱、小说工作台和官方技能市场读取同一真实项目；
- 小说工作台只展示章节、候选审阅、一致性检查和导出，不显示图像、视频与旧任务模块；
- 官方技能市场显示“小说章节创作”“一致性检查”为已内置，“AI 漫剧分镜”为后续开放；
- 普通用户侧 Base URL 输入框为 0，自定义模型/API Key 入口为 0；
- 未配置云端时始终显示“服务未连接”和“橙果AI托管”，不伪造成功；
- 完整关闭并重启桌面进程后，再次打开橙果AI产品面板，活动项目及 Workspace/Session 绑定保持不变。

截图证据：

- `output/playwright/p0-desktop-dashboard.png`
- `output/playwright/p0-desktop-novel-workbench.png`
- `output/playwright/p0-desktop-skills.png`
- `output/playwright/p0-desktop-restart.png`

自动截图通道最初被 Windows 窗口捕获机制超时中止；随后使用系统可访问性树完成原生窗口验证，并通过 Electron 本地调试通道对同一渲染进程截图与交互。没有关闭、修改或绕过系统安全机制。

## 3. P0 结论

README 中的六项 P0 验收条件全部通过，P0 可以视为全面完成。下一阶段只进入 P1 小说核心闭环，不提前建设卡密后台、企业权限、图片、视频、TTS 或规模化工程能力。

以下是非 P0 阻塞项：

- 未签名开发模式会输出 Electron CSP 警告，正式打包时使用生产 CSP 验证；
- 启动早期日志偶发 `mandatory-status` handler 注册竞态，但不影响窗口启动、项目操作、持久化或重启恢复；放入桌面发行加固清单；
- 正式安装包、代码签名和 Primary Runtime 离线/镜像策略属于发布工程，不作为 P0 产品壳验收门。

## 4. 当前环境说明

- 本机 `node` 为 `v22.11.0`，而锁定的 DSH 基线要求 Node `>=24.9.0`；
- Node 22 在任务回归中出现过 Windows 临时文件 `EPERM`，Node `v24.9.0` 完整检查通过；
- 上游桌面构建和本项目正式检查统一使用 Node `>=24.9.0`；
- 不为绕过版本要求而降低上游 `engines`。

