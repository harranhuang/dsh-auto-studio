# @dsh-auto-studio/ent-bundle

橙果AI P0 的 DSH bundle。当前目标是建立真实项目作用域、小说工作台骨架和官方能力入口，不再按旧原型的 P0–P8 路线继续堆功能。

## 当前公开能力

- 橙果AI侧栏入口与“左侧导航 / 中央工作区 / 右侧上下文”的三栏产品壳；
- 小说项目创建、当前项目持久化和项目总览；
- 项目与 workspace/session 的持久化绑定契约；
- 小说章节候选、对比、采纳、拒绝、编辑、历史和导出；
- 官方技能目录，P0 只同步小说章节与一致性检查技能；
- `managed/customer` 网关数据契约；普通用户默认只能看到托管模式；
- 未配置 `CHENGGUO_CLOUD_BASE_URL` 时明确显示“服务未连接”。

旧原型的图像、TTS、任务队列和 AI 漫剧实现暂时保留在内部模块，P0 preset 与小说界面不注册、不展示这些能力；是否复用将在对应阶段重新评审。

## P0 接口

- `GET /api/ent-studio/bootstrap`：产品、上游基线、网关状态、当前项目和官方技能；
- `GET|PUT /api/ent-studio/active-project`：Host、Agent 与工作台共享的当前项目；
- `PUT /api/ent-studio/projects/:id/binding`：保存真实 workspace/session 身份；
- 既有的项目、候选稿、章节、审校与小说导出接口继续保留。

所有接口都经过 DSH 会话鉴权。产品契约位于 `product.js`，不得写入任何 API Key。

## 校验

```bash
pnpm check
```

校验只使用临时目录和本地 mock，不调用真实文本、图像、视频或 TTS 模型。
