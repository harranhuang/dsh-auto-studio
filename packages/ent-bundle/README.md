# @dsh-auto-studio/ent-bundle（P0 骨架）

文娱垂直工作台的最小可安装 bundle：**Host 路由 + Client 侧栏入口 + 主面板页面**，用于验证双半链路与开发流程。

## 这个版本做了什么

- Host 半（`index.js`）：`inject = ['webServer']`，注册 `GET /api/ent-studio/ping`。
- Client 半（`client.js`）：注册 `sidebar.panellist` 入口（侧栏「文娱工作台」）与 `main` keyed 面板（页面），页面会请求 Host 的 ping 并展示结果。
- 组合包清单（`package.json`）：`dsh.bundle.patch` + `dsh.client`；无运行时依赖。
- 展示元信息（`locale/en.json`、`locale/zh.json`）。

## 安装到开发 profile

前提：一个**独立的** DSH 开发实例（见仓库 `docs/03-dev-env-and-windows.zh.md`），不要装进日常 `desktop` profile。

```bash
cd ~/dsh-dev/deepseek-harness           # DSH 源码 checkout（或使用 npm 版 dsh）
export DSH_HOME="$HOME/dsh-dev/home"    # 隔离 home

pnpm dsh plugin --profile dev add file:/Users/hhr/dsh-auto-studio/packages/ent-bundle
pnpm dsh --profile dev --dump-config | grep -A2 ent-bundle
pnpm dsh --profile dev web --no-open --port 3081
```

打开 `http://127.0.0.1:3081`，侧栏应出现「文娱工作台」；点击后主面板显示 Host ping 的 JSON。

## 验收

1. `--dump-config` 出现 `# == @dsh-auto-studio/ent-bundle` 层；
2. 侧栏出现「文娱工作台」；
3. 点击后页面显示 `{"ok":true,"service":"ent-studio",...}`；
4. 卸载后（`dsh plugin --profile dev remove @dsh-auto-studio/ent-bundle`）侧栏入口消失、重启无报错。

## 下一步

- 增加项目数据模型与工具（`ent_project_create`、`ent_doc_read/save`、`ent_storyboard_save`、`ent_export`）；
- 增加 preset（文娱工作台，白名单）与随包技能；
- 再按需拆成 `ent-host` / `ent-client` / `ent-preset` / `ent-bundle`。
