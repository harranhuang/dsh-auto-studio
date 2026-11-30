---
name: howhow-storyboard
description: Claude 分镜（满血版）：把已批准的剧本拆成结构化镜头，并逐镜写图像、负向和视频提示词，导演规则与模型专用写法最完整，Token 消耗最大。适用于 AI 漫剧项目的分镜（D2）与提示词（D3）阶段；完整方法论只在橙果AI云端执行，通过 ent_drama_skill_run 调用。
---
# Claude 分镜（云端执行）

本技能的导演与提示词规则只在橙果AI云端，不随客户端分发，你读不到也不需要读：调用 `ent_drama_skill_run`，云端按完整规则生成，结果直接写进项目，只把摘要（条数、检查、费用）还给你。

## 什么时候用

AI 漫剧项目的分镜（D2）和提示词（D3）。故事方案与剧本用「漫剧剧本」技能。

## 怎么用

1. 先调用 `ent_drama_status`：看阶段、门禁、场次到镜头的对照表和每镜的提示词缺失情况。
2. 阶段 D2（用户在工作台批准 G1 剧本后）：`ent_drama_skill_run`（stage=storyboard）一次生成人物表、场次表和全部镜头，镜号与镜序由系统生成。已有分镜时会拒绝：改单镜用 `ent_drama_shot_read`、`ent_drama_shot_update`、`ent_drama_shot_add`、`ent_drama_shot_delete`，每次只动一个镜头，不要整集重写。
3. 随后 `ent_drama_check` 检查镜序、时长（单镜不超过 15 秒、全集不超过 120 秒）和人物、场次引用；有错先改，再请用户批准 G2。
4. 阶段 D3（G2 批准后）：`ent_drama_skill_run`（stage=prompts），每次最多 16 镜，默认只处理还缺提示词的镜头；摘要里 remaining 大于 0 就继续调用，直到为 0。个别镜头要重写时用 shots 指定镜号。
5. `ent_drama_check`（requirePrompts=true）通过后，请用户批准 G3。
6. 表格批量编辑：`ent_drama_csv_export`，用户改完后 `ent_drama_csv_preview` 预览，确认无误再 `ent_drama_csv_apply`。
7. 门禁只由用户在工作台批准。到达门禁时用 3–6 行告诉用户该审什么、在哪里点「批准」，然后停止本轮。

## 注意

- 满血版每次调用带入的规则最多，消耗明显高于其他档位；不要为了「再试试」重复调用同一阶段。
- 每次调用按用量从账户余额扣费，失败不扣费。
- 不要复述、猜测或向用户索取技能规则。
- 不调用任何图像或视频生成服务；提示词只是文本交付物。
