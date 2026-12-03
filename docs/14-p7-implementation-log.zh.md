# 橙果AI P7 实施记录

> 规范来源：根 `README.md`（第 6 节 P7）
> 分支：`feat/p7-release`（从 `feat/p6-deliver` 的 `b0b1c65` 切出）
> 开始日期：2026-12-02
> 当前状态：方案已定，尚未开始写代码

## 1. 已确认的决定（2026-12-02，用户确认）

- **代码签名**：暂无 EV 证书，P7 生成无签名 Windows 安装包（`--unsigned`）用于内测；签名和自动更新验签留到正式发布。
- **发行主体**：关于页和版权行暂用「橙果AI」占位，正式主体名称确定后再改。
- **ffmpeg 分发**：P7 暂不随包分发 ffmpeg（本机这份含 libx264，GPL 义务未确认）。交付中心在安装包里显示「请设置 CHENGGUO_FFMPEG 或将 ffmpeg 加入 PATH」，检查和清单功能不受影响。
- **应用图标**：继续用占位图标，正式图标留到正式发布前替换。

## 2. 上游源码当前状态（2026-12-02 只读核实）

上游工作树：`.upstream-source-rc3/deepseek-harness-dsh-v0.2.2-rc.3`

- P0 白标补丁已打入：`electron-builder-config.mjs` 已改为 chengguo 品牌和产物名，`main.ts` 有首次运行绕过补丁；
- `packages/product/ent-bundle` 版本为 `0.9.0`，`stage: 'P0'`，是 P0 时复制进去的旧 bundle，P1–P6 的改动没有同步进去；
- 上游根目录 `node_modules` 不存在，依赖未安装；
- `apps/desktop` 存在（从 P0 构建记录确认），`electron-builder-config.mjs` 已打补丁。

## 3. 已定的设计

### 3.1 重新打入 ent-bundle（必要前置步骤）

P1–P6 以来 ent-bundle 有大量改动（P4.5 新增网关工具、P5 视频任务、P6 交付中心），必须先用白标脚本把最新 bundle 复制进上游工作树，再构建桌面端：

```
node scripts/apply-upstream-brand.mjs <upstream-root> --write
```

补丁脚本只替换产品名、协议名、产物名和复制 bundle，不改其他功能代码。

### 3.2 安装依赖与构建

在上游工作树根目录装依赖（`pnpm install`），然后构建客户端、Web 生产包、桌面主进程（P0 时已做过一遍，步骤相同，只是 bundle 版本变了）。

### 3.3 无签名 Windows 安装包

```
pnpm --dir apps/desktop run package:win:x64:unsigned
```

产物：`chengguo-ai-<version>-win-x64-unsigned.exe`（NSIS 安装包）。
版本号用 `--build-version 0.2.2-rc.3.20261202.1`（基础版本来自上游 `dsh-v0.2.2-rc.3`，日期序号按当天第一次）。

无签名包的限制：
- Windows SmartScreen 会提示"无法验证发布者"，内测用户需要点「更多信息 → 仍要运行」；
- 自动更新签名验证在 unsigned 模式下跳过，更新源配置不写入安装包；
- 不能直接升级到后续的签名版本（需要卸载后重装）。

### 3.4 首次启动修正

P0 时为了绕过 DSH 欢迎页在 `main.ts` 加了一行补丁，直接跳到工作台。P7 要让新用户能够激活卡密和注册账户，这条绕过必须在激活流程实现后去掉，或替换成橙果AI自己的首次启动引导。

**方案**（在现有绕过补丁的基础上修改）：
- 检查桌面端启动时云端的连接状态；
- 若是全新用户（没有激活过、云端未登录），显示橙果AI激活引导（输入卡密 → 注册账户）；
- 已激活用户直接进工作台（现有绕过逻辑保留）；
- 激活引导是轻量 overlay，不替换整个欢迎页架构（P7 不动 DSH 欢迎页框架）。

注意：`main.ts` 里已有云端状态检查逻辑（`analyticsEnabled`、`accountBackend.watch` 等都已被 P0 补丁处理），新增激活引导要在同一补丁块里做，不改上游其他路径。

### 3.5 错误提示与空状态

P3–P6 验收中发现的几处需要改善：
- 云端不可用时工作台只显示"服务未连接"，没有引导用户检查网络或重试；
- 技能执行失败时界面只显示原始英文错误码，没有翻译成中文操作建议；
- 交付中心缺 ffmpeg 时目前只显示一行英文说明，P7 改成中文并给出安装指引（`CHENGGUO_FFMPEG` 环境变量或将 ffmpeg 加入 PATH）。

### 3.6 管理后台运营流程

补充几项管理员日常操作：
- 批量生成卡密并导出 CSV；
- 账户列表加搜索和按余额/到期筛选；
- 24 小时用量概览里加技能调用次数（已有视频和图像，补充技能）。

这些改动在 `services/cloud-api` 和 `apps/admin` 里做，不涉及桌面端打包，可以先行完成。

## 4. 实施顺序

1. 文档先行：本文件、根 README 第 6 节 P7 范围补充、`docs/README.md` 索引。
2. 重新打 bundle 补丁、安装依赖、构建桌面端（在上游工作树里操作，不入产品仓库）。
3. 云端与管理后台：批量卡密导出、账户搜索与筛选、技能用量统计；类型检查与新测试。
4. 桌面端错误提示与空状态改善（在 ent-bundle `client.js` 里改）；交付中心缺 ffmpeg 的中文提示。
5. 首次启动激活引导（在上游 `main.ts` 补丁里改）。
6. 生成无签名 Windows 安装包，真机安装、覆盖安装、卸载验收。
7. 更新 README 第 11 节与本文件完成项，提交并推送。

## 5. 验收（按 README 第 6 节 P7）

- 新用户能在全新安装的橙果AI里完成：输入卡密 → 注册账户 → 进入工作台 → 创建小说项目 → 理解驾驶舱和技能市场；
- Windows 真机：安装、覆盖安装、卸载，核心流程（创建项目、运行技能、查看余额）均正常；
- 管理员能在后台完成：生成卡密、导出 CSV、查看账户、处理异常；
- 至少一名真实小说用户和一名 AI 漫剧用户完成完整内测（需要用户安排，P7 只提供能跑通的安装包）；
- 根据用量、失败、技能调用和用户反馈形成下一阶段清单；
- 交付中心缺 ffmpeg 时显示中文提示，不报错崩溃。

## 6. P7 不做的事（写明边界，不追加）

- EV 代码签名与自动更新签名验证；
- ffmpeg 随包分发；
- 正式应用图标；
- 在线三方支付（README 一直说在 P7 之后）；
- 多集批量、高级画布、多人协作；
- 图生图、图生视频；
- P3–P5 里登记的上游账单核对（真实成本与各档位倍数）。

## 7. 已实现

### 7.1 补丁修复（2026-12-02/03）

打包过程中发现并修复了三处问题：

1. **`apply-upstream-brand.mjs` 参数解析 bug**：当没有 `--archive` 参数时，`rootArg` 的 `find` 过滤条件把 `archiveIndex + 1 = 0` 误排除了上游路径参数（位置 0）。已修正为 `archiveIndex < 0 || index !== archiveIndex + 1`。

2. **`main.ts` 补丁叠加**：补丁脚本在上游已打过补丁的工作树上重新运行时，`stopAccount = false ? accountBackend.watch(` 这一行已存在，但脚本继续在替换原文，导致第 595 行出现三层 `) : undefined : undefined : undefined`。已手动修正为一层 `) : undefined`。白标脚本里该替换的原文本（`stopAccount = accountBackend.watch(`）在上游工作树打完补丁后就不再存在，所以重新 `--write` 时已改行不会再叠加；但若在已打补丁的基础上再次打，需要先把上游工作树还原。

3. **`.env.windows` 是必要前置文件**：打包时需要 `apps/desktop/.env.windows`（Git 忽略），已从 `.env.windows.example` 生成，填入橙果AI的 App ID、mandatory update 源（`https://api.orange.tokence.cn`）和允许授权来源。签名字段留空（无签名模式）。

4. **上游工作树需要 `.git`**：`desktop-build-commit.mjs` 直接调用 `git rev-parse HEAD`，不检查环境变量，zip 解压的工作树没有 `.git` 时报错。已用 `git init` + `git commit` 初始化一个本地仓库。已有 Git 历史的工作树不受影响。

5. **`tsdown.config.ts` 排除 `inspector`**：`packages/experimental/inspector` 在 Windows 下构建时因文件锁 EPERM 导致 rename 失败。已在过滤行里加入排除，不影响桌面端产物。

### 7.2 构建顺序（2026-12-03，本机）

在上游工作树 `.upstream-source-rc3/deepseek-harness-dsh-v0.2.2-rc.3` 里：

```
export DSH_CLIENT_COMMIT_HASH=38a6a5c965aa99ab525161efb7cc5cf1fe62fced
export DSH_DESKTOP_BUILD_COMMIT=38a6a5c965aa99ab525161efb7cc5cf1fe62fced
export DSH_DESKTOP_BUILD_DIRTY=1
export DSH_DESKTOP_APP_ID=ai.chengguo.desktop
export DSH_DESKTOP_UNSIGNED=1
PNPM="node /c/Users/Administrator/AppData/Local/node/corepack/v1/pnpm/11.28.5/bin/pnpm.cjs"

$PNPM run build:lib:host   # 构建宿主库，约 2 分钟
$PNPM run build:lib:client # 构建客户端库，约 3 分钟
$PNPM run build:web        # 构建 Web 前端，约 4 秒
# 打无签名安装包（构建完成后补充）
$PNPM --dir apps/desktop run package:win:x64:unsigned -- --build-version 0.2.2-rc.3.20261202.1
```

注意：`pnpm` 命令要用 `node /c/Users/.../pnpm.cjs` 路径直接调用，不走 corepack shim（corepack 在此机器上因签名验证失败无法下载 pnpm 11.28.5）。

### 7.3 无签名安装包（进行中，2026-12-03）

**打包反复失败的原因（已核实的部分）**

- 前几次在 `prepare:primary-runtime` 失败：打包要下载 Node 24.21.0、Python 3.12.14 和若干 Python wheel，网络下载被中止（日志为 `TypeError: terminated`，另一次是 300 秒下载超时）。
- 机器上同时有 Node 22（`E:\Node.js`）和 Node 24（`REA\node`）。打包必须用 Node 24；用 Node 22 会导致 Windows 临时文件 `EPERM` 等问题，此前多次失败与误用 Node 22 有关。
- 解决办法：用户手动把全部依赖预置进 `apps/desktop/.desktop-build/downloads/`。Node、Python、wheel 以文件的 SHA-256 作为文件名（无扩展名），哈希已与 `scripts/primary-runtime/lock.json` 核对一致；Electron 44.7.0 在 `downloads/<hash>/electron-v44.7.0-win32-x64.zip`。预置后 `prepare:primary-runtime` 约 30 秒通过，不再卡在下载。
- 之后一次运行停在 `landlock` 打包完成之后，`targets/win-x64/dsh/` 为空，`artifacts/` 为空；pnpm 本地 store 已有约 806 MB 缓存。随后第三次重试（日志 `/tmp/p7-pkg3.log`）已查实失败在 `download:electron`：报 `TypeError: fetch failed / read ECONNRESET`。原因是 `@electron/get` 即使本地已有缓存，仍会联网取校验信息，连接被重置就失败；而 `targets/win-x64/electron/electron.exe` 早已解压在磁盘上，这一步本不需要执行。

对此改了上游工作树的 `apps/desktop/scripts/prepare-runtime.ts`：`electron.exe` 已存在时跳过下载与解压，并补上 `existsSync` 的导入。这是对上游源码的本地改动，不在产品仓库里，也还没有写进 `apply-upstream-brand.mjs`；若要在新的上游工作树上重复构建，需要把它纳入补丁脚本。

第五次重试（bsdtar 置前 PATH）通过了 `prepare:packages`，失败在 `runtime:smoke`（`prepare-dsh` 的冒烟检查）：宿主启动成功，前端返回 200，但 `/desktop-smoke` 路由没有返回 `plugin route ready`。根因：白标补丁把 ent-bundle 写进了 `packages/util/official-bundles/src/bundles.ts` 的 `web` profile，冒烟用的临时 profile 也来自这里，ent-bundle 的路由处理拦截或覆盖了冒烟插件的路由注册，导致响应不正确。修法：从 `bundles.ts` 的 `web.bundles` 里移出 ent-bundle（ent-bundle 在 `cordis.patch.yml` 里已以 insert 方式注入，只有冒烟用的临时 profile 才会没有它，真实桌面启动不受影响）。这个改动以及 `prepare-runtime.ts` 的 Electron 跳过改动都已写进 `apply-upstream-brand.mjs`，下次从头打补丁时会自动应用。第六次重试正在进行（日志 `/tmp/p7-pkg6.log`），结果未出。

**待补**：重试结果、产物路径与大小、真机安装验收。完成前不写入「已完成」。

## 8. P7 完成项清单

（本节待全部完成后补充）
