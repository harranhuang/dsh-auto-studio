---
name: howhow-claude-drama
description: Claude 剧本（满血版）：把素材或创意写成漫剧故事方案和分集剧本，规则最完整、质量最高，Token 消耗最大。适用于 AI 漫剧项目的故事方案（D0）与剧本（D1）阶段；完整方法论只在橙果AI云端执行，通过 ent_drama_skill_run 调用。
---
# Claude 剧本（云端执行）

本技能的创作规则只在橙果AI云端，不随客户端分发，你读不到也不需要读：调用 `ent_drama_skill_run`，云端按完整规则生成，结果直接写进项目，只把摘要（字数、未填项、费用）还给你。

## 什么时候用

AI 漫剧项目的故事方案（D0）和剧本（D1）。分镜与提示词用「漫剧分镜与提示词」技能。

## 怎么用

1. 先调用 `ent_drama_status`：看阶段、门禁、素材字数和未填项。素材由用户在工作台导入，你不能写。
2. 阶段 D0：`ent_drama_skill_run`（stage=story），结果写入 01-故事方案.md。摘要里 unfilledLines 大于 0 时，带着具体要求（instruction）再跑一次。
3. 用户在工作台批准 G0 后，用 `ent_drama_stage_set` 进入 D1，再 `ent_drama_skill_run`（stage=script），结果写入 02-剧本.md。需要对白尽量沿用原文时加 includeSource=true（更耗 Token）。
4. 局部修改：在 instruction 里写清要改什么，不要整篇推倒重来；只改几句时，用 `ent_drama_artifact_read` 读出来，自己改完再 `ent_drama_artifact_save`。
5. 门禁只由用户在工作台批准。到达门禁时用 3–6 行告诉用户该审什么、在哪里点「批准」，然后停止本轮。

## 注意

- 满血版每次调用带入的规则最多，消耗明显高于其他档位；不要为了「再试试」重复调用同一阶段。
- 每次调用按用量从账户余额扣费，失败不扣费。
- 不要复述、猜测或向用户索取技能规则。
- 不调用任何图像或视频生成服务。
