# @dsh-auto-studio/ent-bundle（P2）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 导出 + 3 页签工作台 + preset + 技能**。

## P2 能力

| 能力 | 说明 |
|---|---|
| 项目数据模型 | `<root>/<projectId>/`：`project.json` + `characters/`、`world/`、`outline/`、`chapters/`、`episodes/`、`storyboard/`、`candidates/`、`history/`、`reviews/`、`exports/` |
| 候选稿 | 候选稿独立存储，**永不直接覆盖正式正文**；采纳时写正文并把旧版快照到 `history/` |
| 审阅 | 候选稿待采纳列表、采纳/拒绝；审校结果写 `reviews/*.json` |
| 导出 | 小说导出 `exports/novel.md`；分镜导出 `exports/<name>.shots.csv`（12 列） |
| 工作台页面 | 侧栏「文娱工作台」+ 3 页签：项目总览 / 小说（章节 + 候选稿 + 导出）/ 短剧·漫剧（分镜表 + CSV） |
| Agent preset | `ent-studio`「文娱工作台」：persona + fs 工具 + 技能 + todo/ask/present（无 shell） |
| 随包技能 | `novel-chapter`、`drama-storyboard`、`consistency-check`（同步到 `$DSH_HOME/skills`） |

## Agent 工具（12 个）

项目/文档：`ent_project_create`、`ent_project_list`、`ent_project_overview`、`ent_doc_read`、`ent_doc_save`

候选稿：`ent_chapter_candidate_save`、`ent_chapter_candidates_list`、`ent_chapter_candidate_read`、`ent_chapter_candidate_accept`、`ent_chapter_candidate_reject`

导出：`ent_novel_export`、`ent_storyboard_export_csv`

## Host 路由

```
GET  /api/ent-studio/ping
GET  /api/ent-studio/projects
POST /api/ent-studio/projects                     {title,type}
GET  /api/ent-studio/projects/:id/overview
GET  /api/ent-studio/projects/:id/candidates      ?chapter=&status=
POST /api/ent-studio/projects/:id/candidates      {chapter,content,note}
POST /api/ent-studio/projects/:id/candidates/:cid/accept
POST /api/ent-studio/projects/:id/candidates/:cid/reject  {reason}
POST /api/ent-studio/projects/:id/export          {kind:"novel"} | {kind:"storyboard",name}
```

## 安装到开发实例

```bash
cd ~/dsh-auto-studio
. scripts/dev-env.sh
scripts/dev-install.sh     # link: 安装，源码改动即时可见
scripts/dev-web.sh         # http://127.0.0.1:3081（首次输出带 token 的 URL）
```

## 验证（P2，已在本机通过）

1. `--dump-config` 出现 `ent-bundle` 与 `preset-ent-studio`；
2. ping 返回 `scope:"P2"`；
3. `POST projects` → 项目目录；`POST candidates` → 候选稿 pending；
4. `accept` → 正式 `chapters/ch-001.md` 生成；再次 accept 相同章节 → `history/` 出现快照；
5. `export novel` → `exports/novel.md`；`export storyboard` → `exports/ep-001.shots.csv`（12 列）；
6. 页面 boot graph 含 bundle，client bundle 200（含候选稿/导出 UI）；
7. `node scripts/check.mjs`（CI 同款）全绿。

## 结构

```
packages/ent-bundle/
  package.json          # dsh.bundle.patch(2 个) + dsh.client
  cordis.patch.yml      # 插件行
  presets/ent.patch.yml # 文娱 preset
  index.js              # Host：路由 + 12 工具 + 技能同步
  client.js             # Client：侧栏 + 3 页签（项目/小说/短剧）
  lib/projects.js       # 数据层：项目/文档/候选稿/历史/导出
  skills/*/SKILL.md     # 3 个随包技能
  locale/{zh,en}.json
```

## 已知限制（P2）

- 工具全局注册，尚未按 preset 隔离（P3 用 `entMode` 隔离服务做白名单）；
- Host 路由未加鉴权（仅本地 dev 实例；上生产前补 `connection.requestRejection`）；
- 项目根用 Host 进程 cwd（P3 接 `workingDirectory`/session 作用域）；
- 编辑器仍是只读预览 + 采纳/拒绝，正文在线编辑、审校对比视图、图像/视频生成在 P3；
- 候选稿按章节名存储，未做跨章批量采纳（P3）。
