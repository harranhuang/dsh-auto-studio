# @dsh-auto-studio/ent-bundle（P3）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 在线编辑 + diff + 资产/图像生成 + 导出 + preset + 技能**。

## P3 能力

| 能力 | 说明 |
|---|---|
| 章节编辑 | 工作台内直接编辑正文并保存；覆盖前旧版自动快照到 `history/` |
| 候选稿 diff | 候选稿与当前正式章节做行级 diff（客户端 LCS），采纳才会覆盖正文 |
| 审校展示 | Agent 用 `ent_doc_save kind=review` 写审校 JSON，工作台展示结果 |
| 资产库 | `assets/registry.json` + `assets/images/`；图像生成后登记 prompt/model/成本 |
| 图像生成 | `ent_image_generate`：OpenAI 兼容 `/images/generations`，成本/预算记账到 `runs/tasks.json` |
| 路由鉴权 | 所有 `/api/ent-studio/*` 走 `connection.requestRejection`（Host/Origin + 会话凭证） |
| 工作台页面 | 3 页签：项目总览 / 小说（编辑器 + 候选 diff + 审校 + 资产）/ 短剧·漫剧（分镜 + CSV + 资产） |
| Agent preset | `ent-studio`「文娱工作台」（persona + fs + 技能 + todo/ask/present，无 shell） |
| 随包技能 | `novel-chapter`、`drama-storyboard`、`consistency-check` |

## Agent 工具（15 个）

- 项目/文档：`ent_project_create`、`ent_project_list`、`ent_project_overview`、`ent_doc_read`、`ent_doc_save`
- 候选稿：`ent_chapter_candidate_save`、`ent_chapter_candidates_list`、`ent_chapter_candidate_read`、`ent_chapter_candidate_accept`、`ent_chapter_candidate_reject`
- 导出：`ent_novel_export`、`ent_storyboard_export_csv`
- 资产：`ent_image_generate`、`ent_assets_list`、`ent_reviews_list`

## 图像供应商配置（环境变量）

```bash
ENT_IMAGE_BASE_URL=https://api.openai.com/v1   # 必填（OpenAI 兼容）
ENT_IMAGE_API_KEY=sk-...                        # 必填
ENT_IMAGE_MODEL=dall-e-3                        # 可选
ENT_IMAGE_SIZE=1024x1024                        # 可选
ENT_IMAGE_COST_USD=0.04                         # 单张估算成本（记账/预算用）
ENT_IMAGE_BUDGET_USD=5                          # 项目预算上限
```

未配置时：工作台资产区显示"未配置"，`ent_image_generate` 直接报错；其他功能不受影响。

## Host 路由

```
GET  /api/ent-studio/ping
GET/POST /api/ent-studio/projects
GET  /api/ent-studio/projects/:id/overview
GET  /api/ent-studio/projects/:id/candidates         ?chapter=&status=
POST /api/ent-studio/projects/:id/candidates         {chapter,content,note}
GET  /api/ent-studio/projects/:id/candidates/:cid    # 完整候选内容（diff 用）
POST /api/ent-studio/projects/:id/candidates/:cid/accept
POST /api/ent-studio/projects/:id/candidates/:cid/reject
GET  /api/ent-studio/projects/:id/chapters/:name
PUT  /api/ent-studio/projects/:id/chapters/:name     {content}
GET  /api/ent-studio/projects/:id/reviews
GET  /api/ent-studio/projects/:id/assets             # 资产 + provider 状态
GET  /api/ent-studio/projects/:id/assets/:file       # 图片二进制
POST /api/ent-studio/projects/:id/images             {prompt,name,size?}
POST /api/ent-studio/projects/:id/export             {kind:"novel"} | {kind:"storyboard",name}
```

> 所有路由都需要登录会话凭证（`connection.requestRejection`）；用 `scripts/dev-web.sh` 打印的 token URL 打开后，页面同源 fetch 自动带 cookie。

## 安装到开发实例

```bash
cd ~/dsh-auto-studio
. scripts/dev-env.sh
scripts/dev-install.sh     # link: 安装（源码改动即时可见）
scripts/dev-web.sh         # http://127.0.0.1:3081（首次输出带 token 的 URL）
```

## 验证（P3，本机通过）

1. `node scripts/check.mjs` 全绿（含 mock 图像 provider + 预算拦截）；
2. `--dump-config` 出现 `ent-bundle` / `preset-ent-studio`；
3. 页面：小说页签 → 点章节 → 编辑 → 保存（`history/` 出现快照）；
4. 候选稿 → 「对比 diff」显示行级差异 → 采纳后正文更新；
5. 审校结果出现在小说页签底部；
6. 配置图像 provider 后，资产区"生成图像"或 Agent `ent_image_generate` 成功，`assets/registry.json` 与 `runs/tasks.json` 有记录；
7. 未带 token 直接 curl 路由 → 403/拒绝。

## 结构

```
packages/ent-bundle/
  package.json          # dsh.bundle.patch(2 个) + dsh.client
  cordis.patch.yml      # 插件行
  presets/ent.patch.yml # 文娱 preset
  index.js              # Host：路由 + 15 工具 + 鉴权 + 技能同步
  client.js             # Client：侧栏 + 3 页签（编辑器/diff/资产）
  lib/projects.js       # 数据层：项目/文档/候选稿/历史/审校/资产/导出
  lib/images.js         # 图像生成适配器（OpenAI 兼容 + 成本/预算）
  skills/*/SKILL.md     # 3 个随包技能
  locale/{zh,en}.json
```

## 已知限制（P3 → P4）

- 工具仍全局注册，尚未按 preset 白名单隔离（P4 用 `entMode` 隔离服务）；
- 项目根仍为 Host 进程 cwd（P4 接 session workspace）；
- 编辑器无自动保存/并发冲突合并（保存有 history，但无实时协作）；
- 图像仅支持 OpenAI 兼容 `/images/generations`；视频/配音/任务队列未接入；
- Windows 真机尚未人工验收（CI Windows job 已覆盖数据层/语法）。
