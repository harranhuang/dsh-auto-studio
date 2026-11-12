# @dsh-auto-studio/ent-bundle（P1）

文娱垂直工作台的 bundle：**项目数据模型 + 4 个 Agent 工具 + 3 页签工作台 + preset + 技能**。

## P1 能力

| 能力 | 说明 |
|---|---|
| Host 路由 | `GET /api/ent-studio/ping`、`GET/POST /api/ent-studio/projects` |
| Agent 工具 | `ent_project_create`、`ent_project_list`、`ent_doc_read`、`ent_doc_save` |
| 项目数据模型 | `<root>/<projectId>/`：`project.json` + `characters/` + `world/` + `outline/` + `chapters/` + `episodes/` + `storyboard/` + `exports/` |
| 工作台页面 | 侧栏「文娱工作台」+ 主面板 3 页签：项目总览 / 小说 / 短剧·漫剧 |
| Agent preset | `ent-studio`「文娱工作台」：persona + fs 工具 + 技能 + todo/ask/present |
| 随包技能 | `novel-chapter`、`drama-storyboard`、`consistency-check`（P1 同步到 `$DSH_HOME/skills`） |

项目根目录：`$ENT_STUDIO_ROOT`，未设置时为 **Host 进程 cwd** 下的 `ent-projects/`（P1 简化；后续接入 session/workspace 作用域）。

## 安装到开发实例

```bash
cd ~/dsh-auto-studio
. scripts/dev-env.sh
scripts/dev-install.sh     # 用 link: 安装（源码改动即时可见）
scripts/dev-web.sh         # http://127.0.0.1:3081，首次输出带 token 的 URL
```

> 用 `link:` 安装（而不是 `file:`）才能在改代码后不用重装；`file:` 会在 profile 里留一份拷贝。

## 验证清单（P1）

1. `--dump-config` 出现 `ent-bundle` 与 `preset-ent-studio` 两行；
2. `GET /api/ent-studio/ping` 返回 `{"ok":true,...,"scope":"P1"}`；
3. `POST /api/ent-studio/projects` 创建项目 → 工作区出现 `<root>/<projectId>/` 标准目录；
4. 页面侧栏出现「文娱工作台」，3 个页签可切换，项目总览可新建/选择项目；
5. 会话模式选择器出现「文娱工作台」预设；
6. `$DSH_HOME/skills/` 下出现 3 个技能目录。

## 结构

```
packages/ent-bundle/
  package.json          # dsh.bundle.patch(2 个) + dsh.client
  cordis.patch.yml      # 插件行
  presets/ent.patch.yml # 文娱 preset
  index.js              # Host：路由 + 工具 + 技能同步
  client.js             # Client：侧栏 + 3 页签
  lib/projects.js       # 项目/文档数据层（原子写、路径校验）
  skills/*/SKILL.md     # 3 个随包技能
  locale/{zh,en}.json   # 展示元信息
```

## 已知限制（P1）

- 工具全局注册，尚未按 preset 隔离（P2 用 `entMode` 隔离服务做白名单）；
- 章节/分镜只是数据与占位页面，编辑器、候选稿、导出在 P2；
- Host 路由未加鉴权（仅本地开发实例使用；上生产前补 `connection.requestRejection`）；
- 项目根用进程 cwd（P2 接 `workingDirectory`/session 作用域）。
