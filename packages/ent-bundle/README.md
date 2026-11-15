# @dsh-auto-studio/ent-bundle（P6）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 在线编辑 + diff + 资产/图像/TTS + 生成任务队列 + 导出 + preset 作用域工具 + 技能**。

## P6 重点

| 能力 | 说明 |
|---|---|
| **生成任务队列** | 图像/TTS 改为后台任务：`queued → running → succeeded/failed/cancelled`；支持取消、重试、并发上限、任务持久化 |
| **重启恢复** | 进程重启后，遗留 queued/running 任务标记 `failed (interrupted)`，不假装完成 |
| 工具 | 22 个，preset 作用域；新增 `ent_task_start/list/get/cancel/retry` |
| TTS 配音 | OpenAI 兼容 `/audio/speech`；音频资产、成本/预算 |
| 图像生成 | OpenAI 兼容 `/images/generations`；成本/预算 |
| 编辑/审阅 | 章节编辑器（history 快照）、候选稿行级 diff、采纳/拒绝、审校展示 |
| 路由鉴权 | 所有 `/api/ent-studio/*` 走 `connection.requestRejection` |

## 任务 API（Agent 工具 / Host 路由）

```
POST /projects/:id/tasks            {kind:"image"|"tts", name, prompt?/text?, voice?, size?}
GET  /projects/:id/tasks            ?status=
GET  /projects/:id/tasks/:tid
POST /projects/:id/tasks/:tid/cancel
POST /projects/:id/tasks/:tid/retry
```

任务记录：`<project>/runs/generation-tasks.json`；成本/运行账本仍在 `runs/tasks.json`。
并发：`ENT_TASK_CONCURRENCY`（默认 1，按项目）。

## 工具（22 个，仅「文娱工作台」preset 可见）

- 项目/文档：`ent_project_create`、`ent_project_list`、`ent_project_overview`、`ent_doc_read`、`ent_doc_save`
- 候选稿：`ent_chapter_candidate_save/list/read/accept/reject`
- 导出：`ent_novel_export`、`ent_storyboard_export_csv`
- 图像：`ent_image_generate`、`ent_assets_list`、`ent_reviews_list`
- 配音：`ent_tts_generate`、`ent_tts_status`
- 任务：`ent_task_start`、`ent_task_list`、`ent_task_get`、`ent_task_cancel`、`ent_task_retry`

## 环境变量

```bash
# 图像
ENT_IMAGE_BASE_URL=https://api.openai.com/v1
ENT_IMAGE_API_KEY=sk-...
ENT_IMAGE_MODEL=dall-e-3
ENT_IMAGE_SIZE=1024x1024
ENT_IMAGE_COST_USD=0.04
ENT_IMAGE_BUDGET_USD=5

# TTS（未设置时回退到图像供应商的 base/key）
ENT_TTS_BASE_URL=
ENT_TTS_API_KEY=
ENT_TTS_MODEL=tts-1
ENT_TTS_VOICE=alloy
ENT_TTS_FORMAT=mp3
ENT_TTS_COST_USD=0.015
ENT_TTS_BUDGET_USD=5

# 任务并发（每项目）
ENT_TASK_CONCURRENCY=1
```

## 工作台 UI

- 资产区顶部显示任务列表（queued/running/succeeded/failed/cancelled），可取消/重试；
- 生成按钮改为"提交任务"，轮询刷新；任务成功后自动刷新资产；
- 图像/音频资产可预览/播放。

## 验证（P6）

1. `node scripts/check.mjs` 全绿（含 mock 图像/TTS、预算、任务成功/取消/重试）；
2. `/ping` → `version:"0.7.0"`、`scope:"P6"`；
3. 工作台任务状态流转正确；取消后不再产出；失败/取消可重试（新任务）；
4. 重启后未完成任务变为 `failed (interrupted)`（本地可手工验证）；
5. 未带 token → 401；`--dump-config` 仍包含 preset/ent-tools。

## 已知限制（P6 → P7）

- 项目根仍为 Host 进程 cwd（`ENT_STUDIO_ROOT` 可覆盖），未接 session workspace；
- 视频生成未接入；
- 任务进度只有状态，没有百分比（图像/TTS provider 不提供进度）；
- Windows 真机人工验收待执行。
