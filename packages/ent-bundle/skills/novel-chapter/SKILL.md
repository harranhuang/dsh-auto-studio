---
name: novel-chapter
description: Use when planning, drafting, revising or reviewing a novel chapter in an Ent Studio project (章纲 / 草稿 / 候选稿 / 审校).
---

# 小说章节 SOP（P1）

在**已选中项目**的上下文中工作；所有产物落到项目文件，不要只在聊天里给全文。

## 输入

- 项目：`ent_project_list` → `projectId`
- 设定：`ent_doc_read` kind=`world` / `characters`
- 大纲：`ent_doc_read` kind=`outline`
- 前文：`ent_doc_read` kind=`chapter`, name=`ch-00N`

## 流程

1. **章纲**：先写/更新 `outline` 中本章的「目标字数、核心冲突、钩子、伏笔、出场人物」。
2. **草稿**：写 `ent_doc_save` kind=`chapter`, name=`ch-00N`, content=Markdown 正文；保留章节标题与场景分隔。
3. **自检**（对照 `consistency-check` 技能）：人物是否在人物卡中、设定是否冲突、伏笔是否记录、字数是否达标。
4. **候选稿**：修改稿先写为 `ch-00N.v2`（新文件），向用户展示差异与理由；**用户确认前不要覆盖 `ch-00N`**。
5. **定稿**：用户确认后写入 `ch-00N`，并在回复中给出文件路径。
6. **审校**：输出问题清单（引用原文 + 建议），不要擅自大改用户正文。

## 约束

- 不改与本章无关的文件；
- 不虚构未在设定中出现的关键人物/设定，除非用户明确要求；
- 长任务分批：先章纲/单场景，再整章。
