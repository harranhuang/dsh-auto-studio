---
name: drama-storyboard
description: Use when turning a short-drama / motion-comic script into a shot list (分镜表), shot prompts or an export in an Ent Studio project.
---

# 短剧/漫剧分镜 SOP（P1）

## 输入

- 剧本：`ent_doc_read` kind=`episode`, name=`ep-00N`
- 人物/场景/风格：`ent_doc_read` kind=`characters` / `world`
- 已有分镜：`ent_doc_read` kind=`storyboard`, name=`ep-00N`

## 分镜字段（结构化 JSON 数组，写入 `storyboard/ep-00N.json`）

每个镜头至少包含：

- `shot`：镜号（从 1 递增）
- `durationSec`：时长（秒）
- `shotSize`：景别（远景/全景/中景/近景/特写）
- `camera`：运镜（固定/推/拉/摇/移）
- `location`：场景（关联资产/地点）
- `characters`：出场人物（关联人物卡）
- `action`：画面动作
- `dialogue`：台词（可空）
- `light`：光影
- `ambient`：现场声
- `prompt`：画面提示词（供图像/视频生成）
- `continuity`：与上一镜的衔接（首尾帧/动作接续）

## 流程

1. 先读剧本与人物/场景，列出本集「必须成立的事实」（人物、地点、时间、情绪走向）。
2. 按场次拆分镜头；每场先定「总时长 + 节奏」，再逐镜填字段。
3. 写入 `ent_doc_save` kind=`storyboard`, name=`ep-00N`。
4. 自检：时长合计是否接近目标；人物是否都在人物卡中；相邻镜头衔接是否写明；提示词是否复用同一套风格描述。
4.1 关键帧/参考图：用 `ent_image_generate({projectId, prompt, name})` 生成资产（name 用资产编号，如 `chr-linxia-01`、`spc-street-rain`、`kf-ep001-shot03`），生成结果登记在 `assets/registry.json`。
5. 导出：用 `ent_storyboard_export_csv({projectId, name:'ep-00N'})` 生成 `exports/ep-00N.shots.csv`。

## 约束

- 一集内保持同一套人物外观/场景风格描述；
- 不增加未在剧本/设定中出现的角色和场景；
- 超过 60 镜时分批写入，避免单次输出过长。
