# dsh-auto-studio · 文娱垂直 Agent 项目资料

> 目标：基于 DeepSeek Harness（DSH）做一个**小说 + 短剧/漫剧全链条**的垂直工作台。
>
> 本目录是阶段成果，不含可运行代码（按你的要求"先不动手"）。下一阶段从这里开始。
>
> 项目唯一入口是根 [README.md](../README.md)；本目录是详细参考资料。

## 文档

| 文件 | 内容 | 用途 |
|---|---|---|
| [01-architecture-teardown.zh.md](./01-architecture-teardown.zh.md) | 9 个同类项目的架构拆解（包结构、源码、数据模型、工具、UI、跨平台、可借鉴点） | 决定"抄什么、不抄什么" |
| [02-product-blueprint.zh.md](./02-product-blueprint.zh.md) | 小说 + 短剧/漫剧全链条的产品蓝图、完整功能清单、MVP 范围、数据模型、里程碑、评测与风险 | 决定"做什么、先做什么" |
| [03-dev-env-and-windows.zh.md](./03-dev-env-and-windows.zh.md) | macOS 开发环境、与日常 DSH 的隔离方案、Windows 目标策略、版本升级与打包 | 决定"怎么安全地开发" |
| [04-windows-smoke.md](./04-windows-smoke.md) | Windows 办公室电脑的安装/冒烟/回滚清单 | 交付前真机验收 |

## 三句话结论

1. **九个参考项目全部是插件层（L1），没有任何一个改 DSH 内核**；最重的 `dsh-univer-office`（156 MB，含 Rust binding）也只是插件。
2. **你的产品不需要"研究员层"二开**：一个 bundle + 工具 + 工作台 + preset + 技能 + 数据模型即可；深度在领域建模与质量门，不在平台层级。
3. **开发不会破坏当前 DSH**：源码 clone + 独立 `DSH_HOME` + 独立 profile；只要不动 `/Applications/DeepSeek Harness.app`、不把开发插件装进 `desktop` profile 即可。

## 快速校验清单

- [ ] 安装 Node ≥ 24.9（当前 `node -v` 是 20，不够）
- [ ] `corepack enable && corepack prepare pnpm@11.28.5 --activate`
- [ ] `git clone` DSH 并 `git checkout dsh-v0.2.2-rc.2`（与桌面运行时同版本）
- [ ] `pnpm install && pnpm run build`
- [ ] `export DSH_HOME=~/dsh-dev/home`，写 `.env` 的 `DEEPSEEK_API_KEY`
- [ ] `DSH_HOME=... pnpm run dev:web --no-open --port 3081`
- [ ] 产品 bundle 安装到 dev profile，日常 DSH 不动

## 参考材料说明

- 拆解用的原始包在 `/tmp/dsh-research/`（tarball、解包目录、指纹脚本），属于临时副本，可随时删除。
- 版本口径：2026-11-12 拉取的 npm / GitHub 当前发布包；数字随上游迭代会变化。
- 外部链接与文章均为参考资料；具体实现以你安装的 DSH 版本与官方文档为准。

## 下一阶段（建议）

1. 先做 **P0 骨架**：`ent-bundle`（host + client + patch）+ 3 个页面 + 项目数据模型；
2. 再做 **P1 小说闭环**（人物/设定/章纲/草稿/候选/采纳/导出）；
3. 然后 **P2 短剧闭环**（分集大纲/剧本/分镜表/提示词导出）；
4. 生成、剪辑、多用户、白标依次后置。

> 本目录尚未初始化为 git 仓库；建议先 `git init`，把 `docs/` 与后续 `packages/` 一起管理。
