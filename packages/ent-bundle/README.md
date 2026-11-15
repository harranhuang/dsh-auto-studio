# @dsh-auto-studio/ent-bundle（P7）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 编辑/回滚 + 资产/图像/TTS + 任务队列 + 确定性质量门 + 导出 + preset 作用域工具 + 技能**。

## P7 重点：质量门

| 能力 | 说明 |
|---|---|
| **确定性检查** | `lib/checks.js`：不调用模型，检查人物缺失、章节过短、人物未出场、分镜字段缺失、镜号不连续、时长无效、剧本缺失、人物未登记等；报告写 `reviews/consistency-<scope>.json` |
| **历史回滚** | `ent_chapter_history_list` / `ent_chapter_rollback`：从 `history/` 恢复章节，恢复前先把当前版本存 history |
| **工作台** | 小说页「一致性检查」+「历史版本/恢复」；短剧页「一致性检查」；审校结果展示错误/警告数 |
| 工具 | 25 个，全部只在「文娱工作台」preset 作用域注册 |

## 工具（25 个）

- 项目/文档（5）：`ent_project_create/list/overview`、`ent_doc_read/save`
- 候选稿（5）：`ent_chapter_candidate_save/list/read/accept/reject`
- 导出（2）：`ent_novel_export`、`ent_storyboard_export_csv`
- 图像/资产（3）：`ent_image_generate`、`ent_assets_list`、`ent_reviews_list`
- 配音（2）：`ent_tts_generate`、`ent_tts_status`
- 任务（5）：`ent_task_start/list/get/cancel/retry`
- 质量（3）：`ent_check_consistency`、`ent_chapter_history_list`、`ent_chapter_rollback`

## Host 路由（新增 quality）

```
POST /api/ent-studio/projects/:id/checks                 {scope:"all"|"novel"|"drama"}
GET  /api/ent-studio/projects/:id/chapters/:name/history
POST /api/ent-studio/projects/:id/chapters/:name/rollback {file}
```

其余路由：projects / overview / candidates / chapters / reviews / assets / images / audio / tasks / export。
全部需要登录会话凭证（`connection.requestRejection`）。

## 生成任务（P6）

`POST/GET /projects/:id/tasks`、`GET /tasks/:tid`、`POST /tasks/:tid/{cancel,retry}`；任务记录 `runs/generation-tasks.json`；并发 `ENT_TASK_CONCURRENCY`（默认 1）。

## 环境变量

```bash
# 图像
ENT_IMAGE_BASE_URL=https://api.openai.com/v1
ENT_IMAGE_API_KEY=sk-...
ENT_IMAGE_MODEL=dall-e-3
ENT_IMAGE_COST_USD=0.04
ENT_IMAGE_BUDGET_USD=5

# TTS（未设置时回退到图像供应商的 base/key）
ENT_TTS_BASE_URL=
ENT_TTS_API_KEY=
ENT_TTS_MODEL=tts-1
ENT_TTS_VOICE=alloy
ENT_TTS_COST_USD=0.015
ENT_TTS_BUDGET_USD=5

ENT_TASK_CONCURRENCY=1
```

## 验证（P7）

1. `node scripts/check.mjs` 全绿（语法、preset 契约、数据层、图像/TTS、任务、**检查/回滚**）；
2. `/ping` → `version:"0.8.0"`、`scope:"P7"`；
3. 小说页「一致性检查」→ `reviews/consistency-all.json`，显示错误/警告数；
4. 历史版本 → 恢复 → 正文回滚，当前版本进 history；
5. 未带 token → 401；非文娱 preset 看不到 ent_* 工具。

## 已知限制（P7 → P8）

- 项目根仍为 Host 进程 cwd（`ENT_STUDIO_ROOT` 可覆盖），未接 session workspace；
- 视频生成未接入；
- 示例项目、安装包、Windows 真机验收未完成；
- 检查规则是启发式（人物名出现、必填字段、镜号），不是语义级设定冲突检测；后续可加规则 JSON/LLM 辅助复核（但确定性层不依赖模型）。
