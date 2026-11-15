# @dsh-auto-studio/ent-bundle（P4）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 在线编辑 + diff + 资产/图像生成 + 导出 + preset 作用域工具 + 技能**。

## P4 重点

| 能力 | 说明 |
|---|---|
| **preset 作用域工具** | 15 个 `ent_*` 工具不再全局注册，而是由 `./preset.js` 在「文娱工作台」preset 作用域注册；其他模式的会话看不到，减少上下文与误用 |
| 章节编辑 | 工作台内编辑正文并保存；覆盖前旧版快照到 `history/` |
| 候选稿 diff | 候选稿与当前章节行级 diff；采纳才覆盖正文 |
| 审校展示 | `ent_doc_save kind=review` 写审校 JSON，工作台展示 |
| 资产库 | `assets/registry.json` + `assets/images/`；图像生成登记 prompt/model/成本 |
| 图像生成 | `ent_image_generate`：OpenAI 兼容 `/images/generations`；成本/预算记账到 `runs/tasks.json` |
| 路由鉴权 | 所有 `/api/ent-studio/*` 走 `connection.requestRejection` |
| 工作台页面 | 3 页签：项目总览 / 小说（编辑器 + diff + 审校 + 资产）/ 短剧·漫剧（分镜 + CSV + 资产） |
| 随包技能 | `novel-chapter`、`drama-storyboard`、`consistency-check` |

## 工具（15 个，仅「文娱工作台」preset 可见）

- 项目/文档：`ent_project_create`、`ent_project_list`、`ent_project_overview`、`ent_doc_read`、`ent_doc_save`
- 候选稿：`ent_chapter_candidate_save`、`ent_chapter_candidates_list`、`ent_chapter_candidate_read`、`ent_chapter_candidate_accept`、`ent_chapter_candidate_reject`
- 导出：`ent_novel_export`、`ent_storyboard_export_csv`
- 资产：`ent_image_generate`、`ent_assets_list`、`ent_reviews_list`

## 图像供应商配置（环境变量）

```bash
ENT_IMAGE_BASE_URL=https://api.openai.com/v1   # 必填（OpenAI 兼容）
ENT_IMAGE_API_KEY=sk-...
ENT_IMAGE_MODEL=dall-e-3
ENT_IMAGE_SIZE=1024x1024
ENT_IMAGE_COST_USD=0.04
ENT_IMAGE_BUDGET_USD=5
```

未配置时资产区提示"未配置"，`ent_image_generate` 直接报错；其他功能不受影响。

## Host 路由

`/api/ent-studio/*`：ping / projects / overview / candidates（含详情/采纳/拒绝）/ chapters（GET/PUT）/ reviews / assets（列表/文件）/ images / export。全部需要登录会话凭证。

## 安装到开发实例

```bash
cd ~/dsh-auto-studio
. scripts/dev-env.sh
scripts/dev-install.sh     # link: 安装（源码改动即时可见）
scripts/dev-web.sh         # http://127.0.0.1:3081（首次输出带 token 的 URL）
```

Windows 验收流程见 [docs/04-windows-smoke.md](../../docs/04-windows-smoke.md)。

## 验证（P4）

1. `node scripts/check.mjs` 全绿（语法、preset 契约、数据层、mock 图像生成 + 预算）；
2. `--dump-config` 出现 `ent-bundle`、`preset-ent-studio`，且 preset 内出现 `ent-tools` 行；
3. `/ping` 返回 `scope:"P4"` 与 `root`（项目根路径）；
4. 工作台 3 页签可用；编辑保存留 `history/`；候选 diff/采纳正常；
5. 非「文娱工作台」会话不再出现 `ent_*` 工具（preset 作用域）；
6. 未带 token 请求 → 401。

## 结构

```
packages/ent-bundle/
  package.json          # dsh.bundle.patch(2 个) + dsh.client
  cordis.patch.yml      # 插件行（Host 路由 + 技能同步）
  preset.js             # preset 作用域：注册 15 个工具
  presets/ent.patch.yml # 文娱 preset（含 ent-tools 行）
  index.js              # Host：路由 + 鉴权 + 技能同步
  client.js             # Client：侧栏 + 3 页签（编辑器/diff/资产）
  lib/projects.js       # 数据层：项目/文档/候选稿/历史/审校/资产/导出
  lib/images.js         # 图像生成适配器（OpenAI 兼容 + 成本/预算）
  skills/*/SKILL.md
  locale/{zh,en}.json
```

## 已知限制（P4 → P5）

- 项目根仍为 Host 进程 cwd（`ENT_STUDIO_ROOT` 可覆盖；P5 接 session workspace）；
- 图像生成是同步工具调用，尚无后台任务/取消/重试（P5）；
- 仅图像；TTS/视频未接入；
- Windows 真机人工验收待执行（清单已备）。
