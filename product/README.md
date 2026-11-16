# 橙果AI白标发行层

本目录记录桌面发行身份和临时品牌资产；业务能力仍在 `packages/ent-bundle`。

- 上游基线：`dsh-v0.2.2-rc.3` / `38a6a5c965aa99ab525161efb7cc5cf1fe62fced`
- 发行方式：对独立 DeepSeek Harness 源码工作树运行可重复补丁，不把上游整仓复制进本仓库
- 补丁入口：`node scripts/apply-upstream-brand.mjs <upstream-root> --write`
- 当前覆盖：产品名、协议名、安装包名、应用类别和麦克风说明
- 待正式品牌信息确认后再锁定：发行主体、应用 ID、代码签名、正式图标和更新源

任何补丁都必须先验证上游 commit；不允许对未知版本做模糊全文替换。

