---
name: novel-chapter
description: Use when planning, drafting, revising or reviewing a novel chapter in an 橙果AI project (章纲 / 草稿 / 候选稿 / 审校).
---

# 小说章节 SOP（P1）

在**已选中项目**的上下文中工作；所有产物落到项目文件，不要只在聊天里给全文。

## 输入

- 项目：优先读取 `ent_project_active_get`；没有当前项目时用 `ent_project_list` 选择并调用 `ent_project_activate`
- 设定：`ent_doc_read` kind=`world` / `characters`
- 大纲：`ent_doc_read` kind=`outline`
- 前文：`ent_doc_read` kind=`chapter`, name=`ch-00N`

## 流程

1. **章纲**：先写/更新 `outline` 中本章的「目标字数、核心冲突、钩子、伏笔、出场人物」。
2. **草稿**：在本轮工作上下文中完成 Markdown 草稿，保留章节标题与场景分隔；不要用 `ent_doc_save` 写入正式章节。
3. **自检**（对照 `consistency-check` 技能）：人物是否在人物卡中、设定是否冲突、伏笔是否记录、字数是否达标。
4. **候选稿**：用 `ent_chapter_candidate_save({projectId, chapter:'ch-00N', content, note})` 保存草稿；这是生成内容唯一允许的落盘入口，**不要直接写 `chapters/` 正式正文**。
5. **展示**：用 `ent_chapter_candidates_list` / `ent_chapter_candidate_read` 给用户看候选与改动说明；用户拒绝则 `ent_chapter_candidate_reject`。
6. **采纳**：用户确认后 `ent_chapter_candidate_accept`（写正式正文，旧版自动进 `history/`）。
7. **审校**：输出问题清单（引用原文 + 建议），不要擅自大改用户正文；结果用 `ent_doc_save kind=review` 存入 `reviews/`。
8. **导出**：`ent_novel_export` 生成 `exports/novel.md`。

## 约束

- 不改与本章无关的文件；
- 没有用户明确采纳时，不得调用 `ent_chapter_candidate_accept`；
- 不虚构未在设定中出现的关键人物/设定，除非用户明确要求；
- 长任务分批：先章纲/单场景，再整章。
