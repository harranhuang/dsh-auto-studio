# @dsh-auto-studio/ent-bundle（P5）

文娱垂直工作台 bundle：**项目数据模型 + 候选稿审阅 + 在线编辑 + diff + 资产/图像/TTS 配音 + 导出 + preset 作用域工具 + 技能**。

## P5 重点

| 能力 | 说明 |
|---|---|
| **TTS 配音** | `ent_tts_generate`：OpenAI 兼容 `/audio/speech`；产物存 `assets/audio/`，登记文本/模型/音色/成本 |
| 音频资产 | 工作台可播放、`assets/registry.json` 统一登记、`/assets/:file` 同源提供 |
| 成本/预算 | 图像与 TTS 均写 `runs/tasks.json`；共享项目预算，超限拒绝 |
| preset 作用域工具 | 17 个工具只在「文娱工作台」preset 注册（P4 起） |
| 章节编辑 / diff / 审校 | 同 P3：编辑器、行级 diff、审校结果展示 |
| 路由鉴权 | 所有 `/api/ent-studio/*` 走 `connection.requestRejection` |

## 工具（17 个，仅「文娱工作台」preset 可见）

- 项目/文档：`ent_project_create`、`ent_project_list`、`ent_project_overview`、`ent_doc_read`、`ent_doc_save`
- 候选稿：`ent_chapter_candidate_save`、`ent_chapter_candidates_list`、`ent_chapter_candidate_read`、`ent_chapter_candidate_accept`、`ent_chapter_candidate_reject`
- 导出：`ent_novel_export`、`ent_storyboard_export_csv`
- 图像：`ent_image_generate`、`ent_assets_list`、`ent_reviews_list`
- 配音：`ent_tts_generate`、`ent_tts_status`

## 环境变量（图像 / TTS）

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
```

未配置时对应区域显示"未配置"，相关工具直接报错；其他功能不受影响。

## Host 路由（新增 audio）

```
POST /api/ent-studio/projects/:id/images   {prompt,name,size?}
POST /api/ent-studio/projects/:id/audio    {text,name,voice?}
GET  /api/ent-studio/projects/:id/assets   # 资产 + image/TTS provider 状态
GET  /api/ent-studio/projects/:id/assets/:file
```

其余路由同 P4（projects / overview / candidates / chapters / reviews / export）。

## 验证（P5）

1. `node scripts/check.mjs` 全绿（语法、preset 契约、数据层、mock 图像 + TTS + 预算）；
2. `--dump-config` 出现 `ent-bundle` / `preset-ent-studio` / `ent-tools`；
3. `/ping` 返回 `scope:"P5"`、`version:"0.6.0"`、`root`；
4. 工作台资产区分别显示图像与 TTS 配置状态；配置后可生成、可播放；
5. 未带 token 请求 → 401。

## 结构

```
packages/ent-bundle/
  package.json          # dsh.bundle.patch(2 个) + dsh.client
  cordis.patch.yml      # Host 行（路由 + 鉴权 + 技能同步）
  preset.js             # preset 作用域：17 个工具
  presets/ent.patch.yml # 文娱 preset（含 ent-tools）
  index.js              # Host：路由 + 鉴权
  client.js             # Client：3 页签（编辑器/diff/资产/配音）
  lib/projects.js       # 项目/文档/候选稿/历史/审校/资产/导出
  lib/images.js         # 图像生成
  lib/audio.js          # TTS 配音
  skills/*/SKILL.md
  locale/{zh,en}.json
```

## 已知限制（P5 → P6）

- 生成仍是同步工具调用（无后台任务/取消/重试/进度）；
- 项目根仍为 Host 进程 cwd（`ENT_STUDIO_ROOT` 可覆盖；P6 接 session workspace）；
- 仅图像 + TTS，视频未接入；
- Windows 真机人工验收待执行。
