# Windows 冒烟验收清单（办公室电脑）

> 目标：在 Windows 上验证 **P4 bundle**（`@dsh-auto-studio/ent-bundle`）可以安装、启动、编辑、导出，且不碰日常 DSH。
>
> 前提：仓库已推到私有 GitHub；Windows 已安装 Git、Node 24、并登录 GitHub 账号（`gh auth login` 或 GitHub Desktop）。

---

## 0. 一次性准备

```powershell
# Node 24（≥24.9）+ pnpm
node -v
corepack enable
corepack prepare pnpm@11.28.5 --activate
pnpm -v

# DSH CLI（与 Mac 开发实例同版本）
npm install -g @deepseek-ai/dsh@0.2.2-rc.2
dsh --version      # 0.2.2-rc.2
```

拉取产品仓库（私有仓库需要先登录 GitHub）：

```powershell
mkdir $HOME\dsh-dev
cd $HOME\dsh-dev
git clone https://github.com/harranhuang/dsh-auto-studio.git
```

> 不要用 `dsh plugin --profile desktop ...` 去改桌面应用；桌面 profile 由应用独占管理。

---

## 1. 启动隔离的开发实例

```powershell
$env:DSH_HOME = "$HOME\dsh-dev\home"
mkdir $env:DSH_HOME -Force

# 初始化 web profile（首次会自动套用 web 模板）
dsh --profile web --dump-config | Select-Object -First 5

# 安装产品 bundle（源码目录；Windows 用 link: 需要允许符号链接/开发者模式；
# 若失败改用 file:，但每次改代码要重新安装）
dsh plugin --profile web add "link:$HOME\dsh-dev\dsh-auto-studio\packages\ent-bundle"
dsh --profile web --dump-config | Select-String "ent-bundle|preset-ent-studio"

# 启动（首次会打印带 token 的 URL）
dsh web --no-open --port 3081
```

打开终端打印的 URL（形如 `http://127.0.0.1:3081/?token=...`）。

---

## 2. 冒烟检查项

| # | 检查 | 期望 |
|---|---|---|
| 1 | 侧栏出现「文娱工作台」 | 点击后主面板显示 3 个页签 |
| 2 | 项目总览 → 新建项目 | 项目卡片出现；磁盘 `<cwd>\ent-projects\<id>\` 目录完整 |
| 3 | 小说 → 选择项目 → 点 `ch-001` | 编辑器出现；修改并保存 |
| 4 | 再次保存同一章 | 返回 `historyFile`，磁盘 `history/ch-001-*.md` 存在 |
| 5 | 候选稿（由 Agent 或接口创建） | 「对比 diff」显示行级差异；采纳后正文更新 |
| 6 | 导出小说 md | `exports/novel.md` 生成且内容完整 |
| 7 | 短剧 → 分镜表 → 导出 CSV | `exports/<name>.shots.csv` 生成，12 列、UTF-8 |
| 8 | 资产区（未配置图像/TTS Key） | 分别显示"未配置图像供应商"/"未配置 TTS 供应商"；其他功能正常 |
| 8.1 | 配置 TTS 后生成一条配音 | `assets/audio/*.mp3` 生成，页面可播放，`runs/tasks.json` 有成本记录 |
| 8.2 | 资产区生成任务（图像/TTS） | 任务出现 queued/running → succeeded；可取消、失败/取消可重试；重启后未完成任务显示 interrupted |
| 8.3 | 小说页「一致性检查」 | 生成 `reviews/consistency-novel.json`，显示错误/警告/总数 |
| 8.4 | 编辑页「历史版本 → 恢复」 | 正文回滚；当前版本进入 history |
| 9 | 未带 token 直接 curl `/api/ent-studio/ping` | 401/拒绝 |
| 10 | 重启 `dsh web` 后 | 项目/章节/候选稿仍在，无插件激活警告 |
| 11 | 卸载 bundle 后重启 | 侧栏入口消失，无报错 |

> 第 5 项若不想用 Agent，可在 PowerShell 里用 `Invoke-RestMethod` 调 `POST /projects/:id/candidates`（cookies 需带 token）创建候选稿。

---

## 3. 记录与回报

- 截图：项目页、编辑器、diff、导出文件。
- 日志：启动终端里 `dsh web` 的输出（尤其 `warning:` / `error` 行）。
- 结果写回：在 GitHub issue 或 commit 说明里贴"通过/失败 + 截图 + 日志片段"。

---

## 4. Windows 常见坑

| 现象 | 处理 |
|---|---|
| `link:` 安装失败（EPERM/symlink） | 开启 Windows 开发者模式，或改用 `file:` 安装 |
| 文件被占用/`EBUSY` | 关闭预览/编辑器占用；代码已有 rename 重试，但编辑器可能锁文件 |
| 中文/长路径问题 | 项目放在较短路径（如 `C:\work\...`），避免 OneDrive 同步目录 |
| 端口被占 | 换 `--port 3082` |
| 图像生成失败 | 检查 `ENT_IMAGE_BASE_URL` / `ENT_IMAGE_API_KEY` 环境变量（当前用户级），重启实例 |
| 误装到桌面 profile | 立即在桌面「插件」页禁用/卸载；日常 DSH 不受 dev 实例影响 |

---

## 5. 回滚

```powershell
# 停止 web 实例（Ctrl+C）
dsh plugin --profile web remove @dsh-auto-studio/ent-bundle
# 需要时删除隔离 home（不要删 ~/.dsh）
Remove-Item -Recurse -Force $HOME\dsh-dev\home
```
