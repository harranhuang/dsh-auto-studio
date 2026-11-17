# @dsh-auto-studio/ent-bundle

橙果AI的 DSH bundle。当前阶段（P1）提供小说生产线：Agent、官方小说技能与工作台。规范以仓库根目录 `README.md` 为准，实施记录见 `docs/07-p1-implementation-log.zh.md`。

## 组成

| 文件 | 职责 |
|---|---|
| `cordis.patch.yml` | 收敛上游入口（账号、模型设置、插件市场、自动化等），固定「橙果AI」Agent 预设 |
| `gateway.patch.yml` | 模型网关：P1 为 Tokence 开发直连路由，P2 整体替换为橙果云端路由 |
| `presets/ent.patch.yml` | 「橙果AI」Agent 预设：人设、只读文件工具、技能加载、提问、待办、上下文压缩、业务工具 |
| `preset.js` | 预设作用域内注册官方技能提供方与 14 个小说业务工具 |
| `index.js` | 工作台 HTTP 路由 `/api/ent-studio/*`；门禁批准、候选采纳与正式稿编辑只在这里提供 |
| `client.js` | 工作台界面（侧栏入口、三栏布局、五个页面） |
| `product.js` | 产品名、上游基线、网关契约、官方技能目录（品类 → 家族 → 档位） |
| `lib/projects.js` | 项目注册表：元数据、当前项目、Workspace/Session 绑定、技能档位绑定 |
| `lib/novel.js` | 小说数据层：阶段与门禁、产物、场景候选与采纳、历史、状态概览 |
| `lib/novel-checks.js` | 技能 `check.py` / `stats.py` 的 Node 实现 |
| `lib/novel-export.js` | 技能 `export.py` 的 Node 实现 |
| `lib/novel-project.js` | 创建小说项目、保存审稿报告 |
| `lib/skills.js` | 官方技能提供方与橙果运行环境说明 |
| `skills/tokence-webnovel/` | 官方小说技能原文（不修改） |

## 边界

- Agent 没有批准门禁、采纳候选稿、写正式正文的工具，也没有通用写文件工具和 shell。
- 技能只对当前项目绑定的会话可见；没有当前项目时技能目录为空。
- 所有接口经过 DSH 会话鉴权。`product.js` 与补丁文件中不得写入任何 API Key。托管模型路由 `chengguo` 只通过凭据引用 `CHENGGUO_ACCESS_TOKEN` 读取当前登录用户的短期令牌；上游 Key 只在云端。
- 未登录、无有效卡或连不上云端时，整个应用被锁屏覆盖，Agent 工具与模型调用都被拒绝（不设离线宽限）。
- 项目存放在 `$ENT_STUDIO_ROOT`，未设置时为 `$DSH_HOME/chengguo-projects`。

## 校验

```bash
node scripts/check.mjs
node scripts/verify-product.mjs
```

两者都不调用模型。真实模型验收按根 README 第 8 节只跑短样板并记录 Token 用量。
