---
name: consistency-check
description: Use before finalizing or exporting a novel/short-drama project to run deterministic consistency and completeness checks (人物 / 设定 / 分镜 / 格式).
---

# 一致性检查 SOP（P1）

逐项检查并输出「问题清单」，**只报告、不擅自大改**；每项给出文件/字段/原文引用与建议。

## 小说

- [ ] 本章人物是否都存在于 `characters`（姓名/别名/关系）
- [ ] 是否与 `world` 设定冲突（地点、时间、力量体系、社会规则）
- [ ] 伏笔是否有埋设/回收记录（无记录则提示补记）
- [ ] 章纲四要素是否齐全（目标字数/冲突/钩子/伏笔）
- [ ] 字数与目标偏差是否超过 20%
- [ ] 章节文件命名是否 `ch-00N.md` 且连续

## 短剧 / 漫剧

- [ ] 分镜 `shot` 是否从 1 连续；`durationSec` 合计是否接近目标
- [ ] 每个镜头是否具备必填字段（景别/运镜/场景/人物/动作/prompt）
- [ ] 分镜人物是否都在人物卡中；场景是否在场景/地点清单中
- [ ] 台词是否与剧本一致（逐句对照）
- [ ] 相邻镜头是否写明衔接（continuity）
- [ ] 分镜提示词是否复用同一套风格描述（视觉圣经）

## 输出格式

1. **结论**：通过 / 有 N 个问题（按严重度：阻断 > 警告 > 建议）
2. **问题列表**：文件 + 字段 + 原文 + 问题 + 建议
3. **下一步**：建议先修哪 1–3 项

## 保存结果

- 用 `ent_doc_save({projectId, kind:'review', name:'ch-001'（或 ep-001）, content:{...}})` 把检查结果写入 `reviews/`；
- 阻断问题未解决时，不要 `ent_chapter_candidate_accept`，也不要导出。

## 约束

- 检查是确定性的：不调用模型也能给出结论；
- 发现阻断问题时，不要继续导出/定稿。
