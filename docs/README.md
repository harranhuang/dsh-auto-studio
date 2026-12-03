# 橙果AI · 文娱垂直 Agent 项目资料

> 目标：基于 DeepSeek Harness（DSH）构建一个**小说先行、AI 漫剧随后**的付费文娱垂直 Agent 桌面产品。
>
> 项目唯一规范入口是根 [README.md](../README.md)；本目录保存研究、对齐与实施参考。旧文档中的阶段名、产品名或范围若与根 README 冲突，一律以根 README 为准。

## 文档

| 文件 | 内容 | 用途 |
|---|---|---|
| [01-architecture-teardown.zh.md](./01-architecture-teardown.zh.md) | 9 个同类项目的架构拆解（包结构、源码、数据模型、工具、UI、跨平台、可借鉴点） | 决定"抄什么、不抄什么" |
| [02-product-blueprint.zh.md](./02-product-blueprint.zh.md) | 小说 + 短剧/漫剧全链条的产品蓝图、完整功能清单、MVP 范围、数据模型、里程碑、评测与风险 | 决定"做什么、先做什么" |
| [03-dev-env-and-windows.zh.md](./03-dev-env-and-windows.zh.md) | macOS 开发环境、与日常 DSH 的隔离方案、Windows 目标策略、版本升级与打包 | 决定"怎么安全地开发" |
| [04-windows-smoke.md](./04-windows-smoke.md) | Windows 办公室电脑的安装/冒烟/回滚清单 | 交付前真机验收 |
| [05-product-alignment-and-ui-direction.zh.md](./05-product-alignment-and-ui-direction.zh.md) | 第二轮需求对齐、参考工作台取舍、桌面端与管理员后台方向、JSON/CSV 结论 | 解释当前产品决策和界面方向 |
| [06-p0-implementation-log.zh.md](./06-p0-implementation-log.zh.md) | P0 已完成项、自动校验证据、真机待办与环境约束 | 跟踪当前实施进度 |
| [07-p1-implementation-log.zh.md](./07-p1-implementation-log.zh.md) | P1 交付内容、自动校验、真实模型样板与 Token 用量 | 跟踪当前实施进度 |
| [08-p2-implementation-log.zh.md](./08-p2-implementation-log.zh.md) | P2 云端 API、管理员后台、桌面端授权、部署与生产验收 | 跟踪当前实施进度 |
| [09-p3-implementation-log.zh.md](./09-p3-implementation-log.zh.md) | P3 云端技能执行、AI 漫剧数据层与工作台、生产验收、三档位消耗对比、留到 P7 的异常 | 跟踪当前实施进度 |
| [10-p4-implementation-log.zh.md](./10-p4-implementation-log.zh.md) | P4 云端文生图、资产库与右侧画廊、生产部署与真实验收、留到 P7 的问题；图生图尚未实现 | 跟踪当前实施进度 |
| [11-p4.5-implementation-log.zh.md](./11-p4.5-implementation-log.zh.md) | P4.5 路线修正：管家调度上游网关、四个 Key 槽位、通用网关调用、只读核实结果与实施顺序 | 跟踪当前实施进度 |
| [12-p5-implementation-log.zh.md](./12-p5-implementation-log.zh.md) | P5 AI 漫剧视频：只做 H3 文生视频、任务落库与幂等、成片落盘与画廊、未知项与验收预算；图生视频留到后面 | 跟踪当前实施进度 |
| [13-p6-implementation-log.zh.md](./13-p6-implementation-log.zh.md) | P6 拼装与交付：完整性检查、ffmpeg 预览成片、字幕与台词清单、manifest、交付中心；缺失镜头不伪装；ffmpeg 分发与 zip 留到 P7 | 跟踪当前实施进度 |
| [14-p7-implementation-log.zh.md](./14-p7-implementation-log.zh.md) | P7 安装包、首轮付费内测与真实反馈：无签名 Windows 安装包（暂无 EV 证书）、首次激活引导、工作台细节打磨、管理后台运营；ffmpeg 随包分发与代码签名留到正式发布 | 跟踪当前实施进度 |

## 三句话结论

1. **不照抄单个参考项目**：用 `ai-drama` 的生产系统感、`super-novel/novelforge` 的小说审阅、`media-studio` 的资产关系和 `dshmarket` 的目录体验组合出橙果AI。
2. **Agent 是主脑，工作台是可视控制面**：核心竞争力是官方 Skills、MCP、Subagents、领域数据与端到端执行，不是堆页面或再做一个 Chat Bot。
3. **开发顺序严格服从阶段门**：先完成白标产品骨架和小说闭环，再建设卡密/后台，小说验收后才进入 AI 漫剧的分镜、图像与视频链路。

## P0 开始前校验

- [ ] 重新确认 DeepSeek Harness 当前可用的桌面基线版本、源码 tag/commit 和许可文件，不沿用旧文档中的版本假设；
- [ ] 以该基线仓库的 `packageManager`、`engines` 和构建文档确定 Node/pnpm 版本；
- [ ] 使用独立开发目录、`DSH_HOME` 和 profile，不覆盖日常使用的正式应用；
- [ ] 盘点现有半成品代码并按“保留 / 重构 / 删除 / 待验证”登记；
- [ ] 先跑通未修改基线，再做橙果AI白标改造和三栏工作台骨架；
- [ ] API Key 只通过本地秘密配置或云端注入，不写进仓库、安装包和文档。

## 参考材料说明

- 旧研究中的临时 tarball、解包目录和指纹脚本不是仓库正式依赖；实现前应重新验证上游版本。
- 版本口径：2026-11-12 拉取的 npm / GitHub 当前发布包；数字随上游迭代会变化。
- 外部链接与文章均为参考资料；具体实现以你安装的 DSH 版本与官方文档为准。

## 下一阶段（以根 README 为准）

1. **P0**：接管现有代码，完成橙果AI白标产品壳、真实项目骨架和三栏专业工作台；
2. **P1**：完成小说 Agent、官方小说技能包、候选审阅/采纳和导出闭环；
3. **P2**：完成云端控制面、卡密、管理员后台与企业自有网关授权；
4. 小说验收后再进入 **P3–P6 AI 漫剧链路**。

> 测试默认使用 mock、录制响应和短上下文；真实文本/图像/视频调用只在阶段验收运行最少样本，并记录 Token 与生成费用。
