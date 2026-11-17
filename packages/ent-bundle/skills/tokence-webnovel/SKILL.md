---
name: tokence-webnovel
display_name: 爆款网文大师
display_name_en: Bestseller Web Novel Master
description: 一个技能搞定「写」与「审」：既能从一句题材种子写成 8000–15000 汉字的短篇或 30000–50000 汉字的中短篇（立项→概念→人物→大纲→正文→修润→投稿包装，默认第一人称，知乎风/小程序风/下沉世情风），也能独立审读成稿、给出证据化问题清单、返修要求与复验清单。当用户说“写个短篇/中短篇”“把这个梗写成小说”“帮我出人物/大纲/正文”“改成知乎风/小程序风/下沉世情风”“出投稿材料”“把这篇稿改好/润色”，或“审一下这篇稿”“看看为什么被拒”“帮我挑毛病”“这稿行不行”“复验一下”时使用。不用于长篇连载、分镜/漫画/视频脚本、洗稿/未授权改编、代投稿、打分或市场预测。
description_zh: 爆款网文大师：写作+审稿一键双模式。从题材种子到可投稿短篇/中短篇，或独立审读成稿给证据化诊断与返修复验；默认第一人称，含知乎风/小程序风/下沉世情风。
description_en: A single skill for both writing and reviewing web novels. It turns one idea into a submission-ready short story (8,000–15,000 Chinese characters) or novella (30,000–50,000), and independently reviews finished drafts with evidence-based findings, revision requirements and re-check lists. First-person by default; styles are Zhihu, mini-program, and downmarket social-drama.
examples_zh:
- "帮我写个短篇：重生后我把渣男一家送进监狱，第一人称，知乎风"
- "审一下这篇 1.2 万字的短篇，指出问题，不要代写"
- "写个下沉世情风的中短篇：我妈只给我五百生活费，后来养老我每月给她五百"
examples_en:
- "Write a short story (8,000–15,000 Chinese characters): after rebirth, I sent my ex's family to prison. First person, Zhihu style."
- "Review this 12,000-character short story and point out the problems without rewriting it."
- "Write a 30,000–50,000-character downmarket social-drama story about a daughter and her mother."
version: 1.0.1
author: "Tokence"
---

# 爆款网文大师（创作 + 审稿）

装一次，两种用法：**写**（模式 A）和**审**（模式 B）。不是两个技能，也不是两套安装。

## 先判断模式

| 用户意图 | 进入 |
|---|---|
| 写新稿、出概念/人物/大纲/正文、改稿润色、出投稿包、评估题材值不值得写 | **模式 A：创作**（S0–S6） |
| 审已写好的稿、找问题、看为什么被拒、要返修清单、复验改动 | **模式 B：审稿**（B1–B6） |
| 含糊不清 | 问一句“你是想让我写，还是先审这篇稿？”再进入 |

## 交付约定

- **创作体量**：短篇 8000–15000 汉字（默认 10000–13000）；中短篇 30000–50000（默认 35000–45000，**低于 30000 不合格、不得只卡最低线**）。
- **视角**：默认第一人称；第三人称限制视角仅用户明确要求。
- **文风**：`zhihu` 知乎风 / `miniprogram` 小程序风 / `dushi` 下沉世情风。
- **审稿边界**：只诊断不代写、不打分、不预测市场、无证据不成立、不自审。
- **不做**：长篇连载、分镜/漫画/视频脚本、洗稿/未授权改编、代投稿。

## 模式 A：创作（S0–S6 + G0–G5）

### S0 立项（G0 确认）

1. **先给默认值**：短篇按 10000–13000 字、第一人称、按题材推荐文风；中短篇按 35000–45000 字。
2. **一次最多问 3 个问题**（从下面挑缺的）：
   - **Q1 故事核**：一句话「谁 + 想要什么/遭遇什么 + 代价或阻力」。
   - **Q2 文风**：知乎风（智性克制）/ 小程序风（强情绪快节奏）/ 下沉世情风（家庭伦理因果反转）；不确定就按题材推荐。
   - **Q3 体量**：短篇（8000–15000，默认 1–1.3 万）还是中短篇（3–5 万，默认 3.5–4.5 万）。
   - Q4 约束（可选）：参考范文、禁区、目标读者/平台偏好。
   - Q5 交付深度（可选）：一路写到可投稿，还是先只出概念/人物/大纲。
3. **复述确认（G0）**：用 3–5 句复述「写什么、给谁看、多长、文风、视角、禁区」，确认后进入 S1。
4. 用户说“随便你定”：采用默认值并在立项单标注，不再追问；G1/G2/G4/G5 仍按门禁确认。

### S1–S6（每阶段产物落盘，关键节点停下确认）

| 阶段 | 动作与产出 | 门禁 |
|---|---|---|
| S1 概念 | 3 个机制不同的候选（故事核/框架/梗/logline/钩子/卖点/风险）+ 5 维评分 + 推荐 → `02-概念方案.md` | **G1 用户 3 选 1** |
| S2 人物 | 主角/反派/核心配角人物卡 + 关系网 → `03-人物卡.md` | 自检（可抽检） |
| S3 大纲 | 主线骨架 + 场景总表（场次/字数/冲突/信息/情绪/钩子）→ `04-大纲.md` + `05-场景卡.md` | **G2 批准** |
| S4 正文 | 一场一文件写 `正文/第NN场.md`（短篇 500–1000 字/场，中短篇 900–1500），每批 3–5 场；每批跑 `check.py`/`stats.py` | **G3 每批抽检** |
| S5 修润 | rubric 自检 + 冷读五问 + 逐项修 → `08-阶段自检清单.md` | **G4 终稿确认** |
| S6 包装 | 标题 5 候选/导语/梗概/小传/起承转合/分章/关键词 → `07-投稿包.md`；`export.py` 出交付包 | **G5 确认交付** |

### 项目工作区（断点续跑）

```
<项目名>/
├── project-state.json      # stage / gates / selected_option_id（批准字段只能由用户确认后写）
├── 00-项目说明.md  01-立项单.md  02-概念方案.md  03-人物卡.md
├── 04-大纲.md  05-场景卡.md  06-正文格式.md  07-投稿包.md
├── 08-阶段自检清单.md  09-冷读单.md  11-常见错误与修正.md
├── 正文/第NN场.md           # 一场一文件
└── 交付/                    # export 生成：全文.md + 投稿包 + manifest.json
```

## 模式 B：审稿（B1–B6）

**纪律**：独立审稿（不参与创作、不读作者意图）、只诊断不代写、不打分、不预测市场、无证据不成立、不自审。

| 步骤 | 动作 |
|---|---|
| B1 冻结范围 | 篇名/项目/版本/字数口径/视角/文风/审稿范围/审稿人；写清不审什么 |
| B2 机械检查 | 跑 `review_check.py`，把 `机-XX` findings 原样入报告；**脚本 0 条 ≠ 通过** |
| B3 冷读 | 只读前 3 场（卡点更早读到卡点后一场），答五问：①前 300 字看到什么/看懂了吗 ②主角最想要/最怕什么、站谁 ③最气/最爽哪处、还想继续看吗 ④哪里出戏/看不懂/想划走（场次+原句）⑤猜接下来会发生什么 |
| B4 逐族诊断 | 按 `15-review-rulebook.md`：引擎→结构→人物→正文→商业→合规→格式；每条规则 ID + 等级 + 证据 + 判断 + 影响 + 修正方向 |
| B5 定级结论 | P0 阻断 / P1 需修 / P2 建议；结论四选一：**通过 / 有条件通过 / 返修后复验 / 不通过**（P0 未清零不得通过） |
| B6 返修/复验 | 出返修清单（结果式要求，不代写）与复验清单；同一问题 2 轮不过 → 停下交人 |

- 报告用 `templates/20-review-report.template.md`；返修清单 `21-rework-list.template.md`；复验 `22-recheck-report.template.md`；校验：`validate_report.py`。
- **与模式 A 配合**：写完想审时，建议另开会话/子任务，只把正文与范围交给本模式（不给设定/作者意图）；按返修清单回模式 A 修润，再复验。

## 硬性质量边界

- 字数/场次/每场字数按体量标准；**短篇低于 8000、中短篇低于 30000 不合格**（不得只贴最低线）。
- 第一人称优先；全文不得出现上帝视角（写他人内心需有可见依据）。
- 前 300 字要有具体困境/冲突/反常并留钩子；每场有目标-冲突-转折-结尾钩子。
- 主角不降智；反派有真实筹码且会换策略；情感必须改变行动。
- 清除 AI 味（见 `09-anti-patterns-and-compliance.md`）；对话像人话。
- 合规：禁洗稿/抄袭/未授权改编；擦边只到允许尺度；不承诺爆款/过稿；提示 AI 标识要求。

## 运行环境与路径

- 安装后位于 WorkBuddy 技能目录（用户级 `~/.workbuddy/skills/tokence-webnovel/`，或项目级 `.workbuddy/skills/tokence-webnovel/`）；执行脚本用**绝对路径**。
- 脚本为 Python3 标准库（WorkBuddy 内置 Python 3.13，无第三方包）；运行脚本/写文件会按默认权限请求用户批准。
- 中短篇（3–5 万字）必须分批写、每批立即落盘，用 `project-state.json` 与 `正文/` 续跑。

## 校验命令

```bash
# 模式 A
python3 "<技能目录>/scripts/init_project.py" --title "项目名" --type short --style zhihu --out "<项目目录>"
python3 "<技能目录>/scripts/check.py" "<项目目录>" --stage S4
python3 "<技能目录>/scripts/stats.py" "<项目目录>/正文/"
python3 "<技能目录>/scripts/export.py" "<项目目录>"

# 模式 B
python3 "<技能目录>/scripts/review_check.py" "<项目目录或正文文件>" --type auto
python3 "<技能目录>/scripts/validate_report.py" "<审稿报告.md>"
```

- `check.py` 有 ERROR 必须先修再进下一阶段；脚本只做结构/字数/一致性检查，**不等于质量通过**。
- 没有 python3 时按 `templates/08-selfcheck-checklist.md`（创作）或 `20-review-report.template.md` 契约人工校验并报告。

## 按需加载（不要一次全读）

**模式 A**：S0→@references/01-genre-and-tropes.md；S1→@references/02-concept-and-hooks.md + 当前文风册；S2→@references/03-characters-and-relations.md；S3→@references/04-plot-and-structure.md（按需 @references/08-scene-formulas.md）；S4→@references/05-prose-and-style.md + 文风册 + 1–2 篇范文（@references/sample-00-guide.md 起）；S5→@references/10-quality-and-selfcheck.md + @references/09-anti-patterns-and-compliance.md；S6→@references/14-submission-package.md。文风册：@references/11-style-zhihu.md / @references/12-style-miniprogram.md / @references/13-style-downmarket-dushi.md。

范文库（原创示例，仅学句式与情绪处理，不照抄）：@references/sample-00-guide.md、@references/sample-01-short-opening-zhihu.md、@references/sample-02-short-payoff-miniprogram.md、@references/sample-03-emotion-scene-angst.md、@references/sample-04-medium-chapter-social.md、@references/sample-05-hooks-30-examples.md、@references/sample-06-downmarket-dushi-opening.md。

**模式 B**：@references/16-review-diagnosis-path.md → @references/15-review-rulebook.md + @references/18-review-judgment-criteria.md → @references/17-review-rework-recheck.md。

## 成本纪律

- 每阶段只读路由命中的 1–2 册 + 文风册；正文一次只写一场；不反复读全稿。
- 审稿初审只读前 3 场冷读，再按需读全文；不逐句点评、不输出冗长日志。
- 一段对话只推进一个阶段或一个审稿步骤；阶段结束就报告产物与下一步。
