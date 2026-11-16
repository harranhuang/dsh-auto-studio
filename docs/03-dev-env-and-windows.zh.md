# 开发环境、隔离与跨平台（macOS 开发 → Windows 使用）

> **历史研究说明（2026-11-16）**：本文记录上一轮 macOS 插件开发环境，不再是橙果AI白标桌面的现行执行手册；其中 `dsh-v0.2.2-rc.2`、目录和“最终只交付 bundle”等结论已被根 README 覆盖。当前 Windows P0 基线、已完成项和真机待办见 [06-p0-implementation-log.zh.md](./06-p0-implementation-log.zh.md)。

> 回答两个问题：①在本机开发会不会改动/破坏你正在用的这个 DSH？②未来要在 Windows 上用，现在该怎么布局？
>
> 结论先行：**不会破坏，前提是"开发实例"和"日常实例"物理隔离**。你正在对话的这个 DSH 是 `/Applications/DeepSeek Harness.app` 里的签名应用；开发用**源码 clone + 独立 `DSH_HOME` + 独立 profile**，两者互不影响。你的最终产物是**一个 bundle / profile**，不是修改 DSH 本体——所以"开发目标"和"日常使用"可以长期共存。

---

## 1. 先盘点现状

| 事实 | 值 |
|---|---|
| 日常 DSH | Desktop 应用，运行时 0.2.2-rc.2（Node 24.21.0 / pnpm 11.28.5） |
| 安装位置 | `/Applications/DeepSeek Harness.app`（`app.asar` 在签名包内，**只读，不要改**） |
| 日常 profile | `~/.dsh/profiles/desktop`（由桌面应用独占管理） |
| 共享 home | `~/.dsh`（会话、凭据、设置、profiles 都在这里） |
| 本机 Node | `v20.17.0`（**低于源码要求 ≥24.9**，需要另装） |
| 本机 pnpm | `10.11.0`（仓库要求 `pnpm@11.28.5`，用 corepack 解决） |
| 本机 Git | 2.54.0（OK） |

> 注意：`node -v` 是 20，**不能直接 `pnpm install` 源码仓库**（会因 Node 版本/TypeScript stripping 失败）。必须先装 Node 24。

---

## 2. 为什么"开发不会破坏日常 DSH"

三个隔离层：

1. **进程隔离**：日常是 Electron 桌面应用进程；开发是你在终端起的 `dsh web`（源码或 npm）进程。互不干预。
2. **目录隔离**：桌面应用把运行时打在 `app.asar` 里，签名只读；开发用的是另一份 clone（`~/dsh-dev/deepseek-harness`）。
3. **Home / Profile 隔离**：桌面应用用 `~/.dsh/profiles/desktop`；开发实例用你指定的 `DSH_HOME`（例如 `~/dsh-dev/home`）和 `dev`/`web` profile。插件、会话、设置、凭据各归各的。

**唯一的"会互相影响"的情况**：

- 你把开发插件装进了 `desktop` profile（日常用）；
- 你手改了 `~/.dsh` 下的共享文件（`cordis.patch.yml`、profiles 里的 package.json）；
- 你改动了 `/Applications/DeepSeek Harness.app`（会破坏签名/更新）；
- 你让两个实例同时写同一个 profile（桌面应用有单实例锁，但 CLI 和桌面共用同一 `DSH_HOME` 时插件状态会打架）。

只要守住第 6 节的"红线"，就不会影响你当前这个对话里的 DSH。

---

## 3. 推荐目录布局

```
~/dsh-dev/                         # 开发根（不属于产品仓库）
├── deepseek-harness/              # DSH 源码 clone（pin 到 dsh-v0.2.2-rc.2）
└── home/                          # 开发专用 DSH_HOME（隔离会话/凭据/插件）
    ├── profiles/
    │   ├── dev/                   # 你的开发 profile（装产品 bundle）
    │   └── web/                   # 备用
    ├── sessions/
    └── .env                       # DEEPSEEK_API_KEY（仅开发实例用）

~/dsh-auto-studio/                 # 你的产品仓库（当前工作区）
├── docs/
├── packages/
│   ├── ent-bundle/                # 先单包（dsh.bundle + dsh.client）
│   └── ent-host/ ent-client/ ...  # 后续拆分
├── skills/
└── scratch/                       # 临时验证项目
```

---

## 4. 一次性安装开发工具链

```bash
# 1) Node 24（任选 nvm / fnm / volta / homebrew）
nvm install 24 && nvm use 24
node -v            # 必须 >= 24.9

# 2) pnpm：仓库 package.json 固定 pnpm@11.28.5，用 corepack
corepack enable
corepack prepare pnpm@11.28.5 --activate
pnpm -v            # 11.28.5

# 3) 拉源码，pin 到与日常 DSH 同一条版本线
mkdir -p ~/dsh-dev && cd ~/dsh-dev
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
git checkout dsh-v0.2.2-rc.2        # 与桌面运行时同版本（tag 已存在）

# 4) 安装 + 构建
pnpm install
pnpm run build                       # 首次会较久；也可用 pnpm run build:artifacts
pnpm run typecheck                   # 可选，确认环境 OK
```

> 版本说明：本机桌面运行时是 `0.2.2-rc.2`，源码 tag `dsh-v0.2.2-rc.2` 与之对应。**不要把开发环境随便升到 master 最新**，否则你的插件可能"在我机器上好好的，装到日常就用不了"。

---

## 5. 启动开发实例（与日常完全隔离）

```bash
cd ~/dsh-dev/deepseek-harness

# 关键：用独立的 DSH_HOME，别用默认 ~/.dsh
export DSH_HOME="$HOME/dsh-dev/home"
mkdir -p "$DSH_HOME"

# 把 API Key 放到开发 home（不要放共享 home）
printf 'DEEPSEEK_API_KEY=sk-...\n' > "$DSH_HOME/.env"

# 开发模式：先构建产物，再起 Web，并在源码改动时重建 client bundle
pnpm run dev:web --no-open --port 3081
# 打开 http://127.0.0.1:3081

# 或者：用一个 profile 启动
pnpm dsh --profile web --no-open --port 3081
```

说明：
- `dev:web` 会先执行 `build:artifacts`，然后启动并监听 client 源码重建；适合改 DSH 自身 UI。
- 只做插件开发时，用 `pnpm dsh web`（或 `dev:web --skip-build`）即可，因为你的插件产物是你自己构建的。
- 开发实例的会话、凭据、插件都在 `~/dsh-dev/home`，**不碰 `~/.dsh/profiles/desktop`**。

---

## 6. 插件开发循环（不碰日常 profile）

### 方式 A：安装到 dev profile（推荐，最接近真实安装）

```bash
# 你的产品仓库里先有一个可安装的 bundle（package.json 声明 dsh.bundle.patch）
cd ~/dsh-dev/deepseek-harness

DSH_HOME=~/dsh-dev/home pnpm dsh plugin --profile dev add \
  file:/Users/hhr/dsh-auto-studio/packages/ent-bundle

# 验证层
DSH_HOME=~/dsh-dev/home pnpm dsh --profile dev --dump-config | grep -A2 'ent-bundle'

# 启动
DSH_HOME=~/dsh-dev/home pnpm dsh --profile dev web --no-open --port 3081
```

### 方式 B：`--patch` 叠加（最快，适合改一行看一行）

```bash
# dev.patch.yml 里 insert 一行，name 指向绝对路径的插件入口
# 例：
# - insert:
#     - id: ent-dev
#       name: '/Users/hhr/dsh-auto-studio/packages/ent-bundle/index.js'
DSH_HOME=~/dsh-dev/home pnpm dsh web --patch ./dev.patch.yml --no-open --port 3081
```

- `--patch` 不会写 profile，重启即失效，适合折腾。
- 客户端半（`dsh.client` / `client.js`）的热更不保证：改完重新构建 + 刷新/重启最稳。桌面端插件 HMR 只在 DSH 自己的 `dev:web` watcher 在跑时对"仓库内 client bundle"生效；**你的外部插件建议：构建 watch + 手动刷新**。

### 方式 C：用 Desktop 自带的插件管理器（仅当你要在"日常实例"里验收）

- 不要用 npm 全局 `dsh` 去改 `desktop` profile（CLI 会拒绝/不生效）。
- 用桌面应用的 **插件 → 添加插件**，或在应用内安装本地目录。
- 验收完**立刻禁用/卸载**；桌面有启动恢复机制（致命错误弹窗可禁用第三方 bundle 后重启），但仍不建议把日常 profile 当试验田。

---

## 7. 红线清单（照做就不会破坏当前 DSH）

1. **不修改** `/Applications/DeepSeek Harness.app`（尤其 `app.asar`）——签名/更新会坏。
2. **不把开发插件装进 `desktop` profile**；开发和验收都走 `~/dsh-dev/home`。
3. **不手写** `~/.dsh/profiles/*/package.json` 或 `cordis.patch.yml`（用 `plugin_manager` / `dsh plugin`）；手写容易和桌面应用打架。
4. **不在桌面 profile 目录里跑 pnpm**；桌面应用独占该 profile。
5. 需要临时在桌面验收时：先在插件页安装 → 验收 → 禁用/卸载；不要留半成品。
6. 定期备份 `~/.dsh/profiles/desktop` 和 `~/.dsh/cordis.patch.yml`（复制即可，不要删）。
7. 默认 `~/.dsh` 是共享的（会话/凭据）；不设置 `DSH_HOME` 的开发实例会和你日常混在一起——**开发一定显式设 `DSH_HOME`**。
8. 不要为了改一行代码去 fork DSH 内核；先确认能不能用插件/patch 解决（90% 可以）。

---

## 8. 版本与升级策略

- **锁版本**：开发环境、产品包 `engines.dsh`、桌面运行时保持同一版本线（`0.2.2-rc.2`）；升级时三处一起动。
- **升级仪式**（每次 DSH 新版本）：
  1. clone/checkout 新 tag，`pnpm install && pnpm run build`；
  2. 用**全新的 `DSH_HOME`** 起实例，装你的 bundle；
  3. `--dump-config` 检查层、启动检查插件激活、跑冒烟用例；
  4. 更新 `engines.dsh` / peer 依赖范围，记录变更；
  5. 再在日常实例验收。
- **预期 breaking**：官方明说 preview 期会有破坏性变更；把"每次升级 1–2 天回归"算进维护成本。
- **兼容性参考**：本项目拆解里，`media-desk` 限 `>=0.2.1-rc.5 <0.3.0`，`novelforge` 限 `>=0.2.1-rc.3 <0.3.0`，`univer-office` 只到 `0.2.1-rc.3`——都是版本范围写死的原因。

---

## 9. Windows 策略（本机 macOS 开发，未来 Windows 使用）

### 9.1 DSH 本身支持 Windows

- 官方提供 Windows x64 桌面安装包；源码开发支持原生 Windows（或 WSL 2，见 `docs/development.zh.md`）。
- 仓库有 Windows CI lane、`package:desktop:win:x64`、Windows 签名/安装器文档。
- 结论：**DSH 跨平台没问题；风险在你的插件依赖和你的打包流程。**

### 9.2 你的产品：坚持"纯 JS/TS + Web 前端"

| 规则 | 原因 |
|---|---|
| 不引入原生模块（`better-sqlite3`/Rust binding/`node-pty`/`puppeteer`） | 每个平台都要编译/下载二进制，Windows 上最容易炸 |
| 数据优先用 `node:sqlite`（Node ≥22.5）或 JSON/文件 | `novelforge` 已证明可行 |
| 外部工具（ffmpeg 等）做成**可选适配器 + 运行时探测** | 缺失时降级；Windows 需自装或用静态二进制 |
| 路径统一 `node:path` / `os.homedir()`，项目内用相对路径 | 不要硬编码 `/`、`~`、盘符 |
| 文件写用"临时文件 → rename"；Windows 补 `EACCES/EBUSY/EPERM` 重试 | `super-novel` 的现成经验 |
| 注意大小写不敏感、长路径、CRLF/BOM | Windows 特有问题 |
| 不要用 `open`/`launchctl`/AppleScript 等 macOS 专属 | 用跨平台打开方式 |
| shell 相关代码区分 bash / pwsh | DSH 有 `dsh-tool-pwsh`，Windows 默认 pwsh |

### 9.3 怎么测 Windows

- **最可靠**：GitHub Actions `windows-latest` 跑构建 + 冒烟（安装 bundle、建项目、读写中文/长路径、导出、重启恢复）。
- **人工验收**：云 Windows x64 机器（RDP）或公司 Windows 电脑；**不要指望 Apple Silicon 上的 x64 模拟 VM 做性能/兼容验收**（能跑但慢，且不代表真机）。
- 冒烟清单：
  1. `dsh plugin --profile dev add` 安装成功、`--dump-config` 出现层；
  2. 中文路径 / 含空格路径 / 长路径读写；
  3. 文件 rename/覆盖/并发锁；
  4. 没有 ffmpeg 时降级、有 ffmpeg 时渲染；
  5. 导出 md/csv；重启后项目恢复；
  6. 插件卸载后无残留。

### 9.4 打包（以后再做）

- 先用 `dsh plugin add` 分发（npm bundle），Windows 用户自己装；
- 白标桌面走 `apps/desktop` 的打包脚本（Windows NSIS + 签名 + 更新源），需要 Windows 构建机/CI；
- 签名、公证、更新托管是独立工程，别在第一版做。

---

## 10. 你的"两个目标"如何长期共存

| | 日常实例（当前对话） | 开发实例 |
|---|---|---|
| 目的 | 用 DSH 干活/对话 | 开发文娱产品 |
| 位置 | `/Applications/DeepSeek Harness.app` | `~/dsh-dev/deepseek-harness` |
| Home | `~/.dsh` | `~/dsh-dev/home` |
| Profile | `desktop`（桌面独占） | `dev` / `web` |
| 插件 | 只装稳定版本 | 随便折腾 |
| 关系 | **互不影响** | **互不影响** |

你的最终产品 = 一个/一组 **bundle + profile 模板**（未来可加白标壳）。它不修改 DSH 本体，所以：
- 你可以一直用当前 DSH 对话；
- 开发在另一个实例里进行；
- 交付时用户是在他们自己的 DSH 里安装你的 bundle（或你打包的白标应用）。

---

## 11. 上手检查清单（照着打勾）

- [ ] 安装 Node ≥24.9，`node -v` 确认
- [ ] `corepack enable && corepack prepare pnpm@11.28.5 --activate`，`pnpm -v` 确认
- [ ] clone DSH，checkout `dsh-v0.2.2-rc.2`
- [ ] `pnpm install && pnpm run build`
- [ ] 建 `~/dsh-dev/home` 并写入 `.env` 的 API Key
- [ ] `DSH_HOME=~/dsh-dev/home pnpm run dev:web --no-open --port 3081` 能打开
- [ ] 产品仓库里创建第一个 bundle 骨架（`package.json` + `cordis.patch.yml` + `index.js`）
- [ ] `dsh plugin --profile dev add file:...` 安装成功、侧栏出现
- [ ] 确认日常 DSH（桌面）未被改动、未被安装任何东西
- [ ] 记录版本号与升级步骤到仓库 README

---

## 12. FAQ：是不是应该直接在 Windows 上开发？

**短答：不是必须。决定因素是"交付形态"，不是"开发机在哪"。**

| 你的交付形态 | 主开发机 | 必须的 Windows 环境 |
|---|---|---|
| DSH 插件 / bundle（用户装进他们自己的 DSH） | **Mac 可以** | Windows CI（装包/启动/读写冒烟）+ 里程碑级的真机或云 Windows 人工验收 |
| 纯 Web / SaaS 工作台 | **Mac 可以** | 只需 Windows 浏览器验证（无原生代码时风险很低） |
| Windows 白标桌面 `.exe` | Mac 可写大部分代码 | **必须有**：Windows 构建机/CI、代码签名、NSIS 安装器、更新源、真机验收 |
| 依赖 Windows 专属能力（本地 GPU、Windows 软件、COM、注册表、驱动） | **Windows 优先** | Mac 只能做 UI/服务端；核心功能在 Windows 上开发 |

三条补充：

1. **"跨平台雷区"不是"禁止 Mac 开发"**，而是"在 Mac 上写得爽、到 Windows 才炸"的那类问题（原生模块、路径、文件锁、shell、编码、安装器）。它们有成熟的规避写法（见 9.2），也有成熟的验证手段（见 9.3）。
2. **不要在 Apple Silicon 上用 x64 Windows 虚拟机当唯一验收环境**：能跑但很慢；Parallels 默认装的是 Windows ARM，x64 应用/原生模块走模拟，结论不代表真机。可靠做法是 GitHub Actions `windows-latest` + 云 Windows x64 或实体机。
3. 一句话：**Mac 开发不是风险，"只在 Mac 上验证"才是风险。** 如果你的时间只够做一件事，优先把 Windows CI 冒烟搭起来，而不是换开发机。

---

## 13. 已踩坑：macOS 桌面内置 Node 不能直接跑 npm 安装的 DSH

**现象**（2026-11-13 实测）：

用桌面应用自带的 Node 24.21 跑 `pnpm add @deepseek-ai/dsh@0.2.2-rc.2` 装出来的 CLI，启动即失败：

```
dsh: fatal uncaught exception: dsh: host preparation failed:
No usable native binding found for node-addon-require-builtin-darwin-arm64 (auto)
...
(code signature ... not valid for use in process: mapping process and mapped file
 (non-platform) have different Team IDs)
```

**根因**：桌面 Electron/Node 是 hardened runtime 签名；npm 预编译原生模块
（`node-addon-require-builtin`）签名 Team ID 不同，macOS 的 library validation 拒绝加载。

**修复**：用**官方 Node 24 二进制**（ad-hoc 签名，无该限制）跑 npm CLI 路线：

- 从 npmmirror 下载 `node-v24.22.3-darwin-arm64.tar.gz`（53MB，比 nodejs.org 快）；
- 用官方 Node + pnpm 11.28.5 安装 `@deepseek-ai/dsh@0.2.2-rc.2` 到 `~/dsh-dev/cli`；
- 用 `~/dsh-dev/bin/{node,pnpm}` 两个 shim 统一 PATH（脚本见仓库 `scripts/dev-env.sh`）。

**结论**：
- 只做**插件开发**：npm CLI + 独立 `DSH_HOME` 就够，不必编译 DSH 源码；
- 要改 **DSH 自身 UI/内核**：再用源码 checkout + `pnpm run build`（官方 Node 24 构建，不要用桌面内置 Node）；
- 日常桌面 DSH 始终不受影响。
