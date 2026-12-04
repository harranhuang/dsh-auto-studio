# 橙果AI P7 实施记录

> 规范来源：根 `README.md`（第 6 节 P7）
> 分支：`feat/p7-release`（从 `feat/p6-deliver` 的 `b0b1c65` 切出）
> 开始日期：2026-12-02
> Windows 内测版已通过工程验收，待小说与 AI 漫剧作者试用。第 7 节保留早期排障记录，当前构建方法和完成项以第 8 节为准。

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
- 本轮覆盖升级验收使用无签名内测包。签名版发布时还要验证从内测版本迁移。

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

### 7.3 无签名安装包早期排障（2026-12-03）

**打包反复失败的原因（已核实的部分）**

- 前几次在 `prepare:primary-runtime` 失败：打包要下载 Node 24.21.0、Python 3.12.14 和若干 Python wheel，网络下载被中止（日志为 `TypeError: terminated`，另一次是 300 秒下载超时）。
- 机器上同时有 Node 22（`E:\Node.js`）和 Node 24（`REA\node`）。打包必须用 Node 24；用 Node 22 会导致 Windows 临时文件 `EPERM` 等问题，此前多次失败与误用 Node 22 有关。
- 解决办法：用户手动把全部依赖预置进 `apps/desktop/.desktop-build/downloads/`。Node、Python、wheel 以文件的 SHA-256 作为文件名（无扩展名），哈希已与 `scripts/primary-runtime/lock.json` 核对一致；Electron 44.7.0 在 `downloads/<hash>/electron-v44.7.0-win32-x64.zip`。预置后 `prepare:primary-runtime` 约 30 秒通过，不再卡在下载。
- 之后一次运行停在 `landlock` 打包完成之后，`targets/win-x64/dsh/` 为空，`artifacts/` 为空；pnpm 本地 store 已有约 806 MB 缓存。随后第三次重试（日志 `/tmp/p7-pkg3.log`）已查实失败在 `download:electron`：报 `TypeError: fetch failed / read ECONNRESET`。原因是 `@electron/get` 即使本地已有缓存，仍会联网取校验信息，连接被重置就失败；而 `targets/win-x64/electron/electron.exe` 早已解压在磁盘上，这一步本不需要执行。

对此改了上游工作树的 `apps/desktop/scripts/prepare-runtime.ts`：`electron.exe` 已存在时跳过下载与解压，并补上 `existsSync` 的导入。这是对上游源码的本地改动，不在产品仓库里，也还没有写进 `apply-upstream-brand.mjs`；若要在新的上游工作树上重复构建，需要把它纳入补丁脚本。

第五次重试（bsdtar 置前 PATH）通过了 `prepare:packages`，失败在 `runtime:smoke`（`prepare-dsh` 的冒烟检查）：宿主启动成功，前端返回 200，但 `/desktop-smoke` 路由没有返回 `plugin route ready`。根因：白标补丁把 ent-bundle 写进了 `packages/util/official-bundles/src/bundles.ts` 的 `web` profile，冒烟用的临时 profile 也来自这里，ent-bundle 的路由处理拦截或覆盖了冒烟插件的路由注册，导致响应不正确。修法：从 `bundles.ts` 的 `web.bundles` 里移出 ent-bundle（ent-bundle 在 `cordis.patch.yml` 里已以 insert 方式注入，只有冒烟用的临时 profile 才会没有它，真实桌面启动不受影响）。这个改动以及 `prepare-runtime.ts` 的 Electron 跳过改动都已写进 `apply-upstream-brand.mjs`，下次从头打补丁时会自动应用。第六次重试正在进行（日志 `/tmp/p7-pkg6.log`），结果未出。

后续构建在 NSIS 下载阶段遇到超时，使用本机已核验的 NSIS 缓存后恢复。随后发现深层构建目录会使包内 Python 无法加载 lxml 的 DLL，将 Windows 无签名产物输出到短路径后，打包后置冒烟全部通过。

## 8. P7 完成项清单

**Windows x64 内测版 `0.2.2-rc.3.20261204.5`，2026-12-04。** 安装文件为 `chengguo-ai-0.2.2-rc.3.20261204.5-win-x64-unsigned.exe`，共 319,746,184 字节。交付副本的 SHA-256 为 `C835B09B1483D04757AB47972C5FC1E4796C7B8B84ED1703A661E7A4698E5729`。Windows Authenticode 状态为 `NotSigned`。

### 构建目录和命令

在这台机器上，产品 Git 仓库位于工作区的 `.codex-audit-repo`。上游源码位于 `.upstream-source-rc3/deepseek-harness-dsh-v0.2.2-rc.3`，固定版本压缩包位于 `.upstream-cache`。修改产品代码和白标脚本后，先从产品仓库执行以下命令，将产品同步到上游工作树。

```powershell
$up = (Resolve-Path '../.upstream-source-rc3/deepseek-harness-dsh-v0.2.2-rc.3').Path
$zip = (Resolve-Path '../.upstream-cache/deepseek-harness-dsh-v0.2.2-rc.3.zip').Path
node scripts/apply-upstream-brand.mjs $up --archive $zip --write
```

构建使用 Node 24、pnpm 11.28.5、Windows x64 工具链、上游固定的运行时下载缓存和第 7.1 节的本机打包配置。全新上游工作树先安装工作区依赖。桌面专用 profile 加载橙果AI的产品插件，通用 Web profile 保持可供上游插件冒烟使用。Windows 应用、快捷方式和 Electron 数据目录使用本产品的标识。

从产品仓库继续执行以下 PowerShell 命令。本机的 electron-builder 缓存中已存在以下固定版本。短路径变量仅影响 Windows 无签名构建输出。

```powershell
$version = '0.2.2-rc.3.20261204.5'
$env:CHENGGUO_WINDOWS_OUTPUT_ROOT = Join-Path (Resolve-Path '..').Path '.p7-build'
$cacheRoot = Join-Path $env:LOCALAPPDATA 'electron-builder/Cache'
$env:ELECTRON_BUILDER_NSIS_DIR = Join-Path $cacheRoot 'nsis/nsis-3.0.4.1'
$env:ELECTRON_BUILDER_NSIS_RESOURCES_DIR = Join-Path $cacheRoot 'nsis-resources/nsis-resources-3.4.1'
$env:ELECTRON_BUILDER_RCEDIT_PATH = Join-Path $cacheRoot 'winCodeSign/winCodeSign-2.6.0'
$env:ELECTRON_BUILDER_7ZIP_PATH = Join-Path $cacheRoot '7zip@1.0.0/7zip-win-x64-a34pt/bin/7za.exe'
$env:PATH = "$env:SystemRoot\System32;$env:PATH"
Push-Location $up
try {
  pnpm --dir apps/desktop run package:win:x64:unsigned --build-version $version
  if ($LASTEXITCODE -ne 0) { throw "打包失败，退出码 $LASTEXITCODE" }
} finally { Pop-Location }
```

安装程序位于 `.p7-build/win-x64/unsigned-artifacts/`，供内测使用的副本位于工作区的 `安装包/`。Git 分支保存产品代码、上游补丁、测试和说明。

### 工程验收

- [x] 构建工具执行打包前后检查。覆盖包内 Node、原生模块、离线插件安装与移除，以及 DOCX、XLSX、PPTX、PDF、图像转换和电子表格重算。
- [x] 在本机独立安装目录运行 NSIS，验证当前用户全新安装、从同日第 4 版覆盖升级至第 5 版、保留用户数据卸载及再次安装。覆盖后原卡密授权与小说均可读取，已安装主程序和 `app.asar` 与构建输出哈希一致。卸载会移除本版程序、卸载项和指向本版的 `chengguo://` 协议，隔离目录内的作品仍然保留。
- [x] 从固定 SHA-256 的上游源码包应用白标脚本，重复应用后核对桌面入口、产品插件配置和打包文件。
- [x] 工作台先拦截未授权写入。新用户输入卡密、用户名和密码后注册，第二步沿用已填卡密确认绑定本机。已有账户可以直接登录。
- [x] 在最终安装版的 Windows 原生窗口使用临时账户和测试月卡，点击「激活」后自动打开创作工作台。直接创建小说《河对岸的信》，驾驶舱显示 S0 立项，打开「官方技能」后可见本项目已启用的通用版。
- [x] 注册、激活、读余额、创建小说项目、打开技能市场、运行漫剧故事技能并把结果保存到项目，重启后可恢复授权、项目和余额。安装版使用本机内存云端和模拟模型，期间真实网关调用与费用均为零。
- [x] 后台可批量导出带 UTF-8 BOM 的卡密 CSV，可组合筛选余额和到期时间，并查看近 24 小时云端技能调用数。浏览器实测生成两张月卡并下载，核对卡号唯一、卡类型正确，核验筛选的账户和空结果。
- [x] 云端自动测试 84 项通过。使用本机 ffmpeg 运行项目回归，覆盖小说、漫剧、图像、视频任务、媒体拼装及缺失镜头处理。管理后台生产构建和云端 TypeScript 检查通过。

从产品仓库复跑安装版验收时，传入**已安装的应用**路径。脚本启动仅监听回环地址的临时云端，使用独立的项目目录和一次性账户。

```powershell
node services/cloud-api/scripts/smoke-installed.mjs 'C:\实际安装目录\橙果AI.exe' '0.2.2-rc.3.20261204.5'
```

### 算力码充值与第 6 版安装包（2026-12-04）

**功能**。算力码（充值码）与时长卡密完全分开：卡密管使用期限，算力码给账户余额充值。面额固定为 20、50、100、200、500 元。用户在桌面端右栏点「充值」，跳转到管理员在后台配置的发卡网链接购买算力码；买到后回到桌面端点「兑换算力码」输入，必须已登录，余额立即到账。企业自有网关模式不扣余额，不显示这两个入口。发卡网的支付环节在第三方完成，本阶段不测，只用算力码本身验证兑换。

- 云端：迁移 `005_recharge.sql` 新增 `recharge_codes` 表，流水类型加入 `redeem`，预置设置项 `recharge.url`（默认留空）。码以 HMAC-SHA256 哈希存储，只保留末 4 位用于列表展示，明文只在生成时返回一次。`POST /v1/client/redeem` 需要登录，用行锁保证同一张码只能兑换一次，并限制连续输错次数。后台接口：生成、列表、禁用、读写充值链接。`/v1/client/me` 同时返回 `rechargeUrl`。
- 管理后台：新增「算力码」页面（状态筛选、选择面额和数量生成、下载带 UTF-8 BOM 的 CSV、禁用未使用的码）；「设置」页新增充值链接（只接受 http 或 https 开头）；操作日志补上中文名称；左侧菜单「管理员密码」改名为「设置」。
- 桌面端：右栏账户卡片新增「充值」「兑换算力码」。充值链接未配置时提示联系客服获取算力码；兑换成功显示到账金额和新余额；失败原样显示云端的中文提示。

**自动验证**。`services/cloud-api/test/api.test.ts` 新增两个用例（算力码的生成、兑换、列表、禁用；充值链接的设置与读取），该文件共 27 项通过。`scripts/check.mjs` 新增兑换用例（提交路径、成功后刷新余额和充值链接、已使用的码恢复为错误且不改余额），`check.mjs`、`verify-product.mjs`、`check-drama.mjs` 全部通过。管理后台 `tsc` 类型检查通过。另用本机内存库起了一个云端实例走完整流程，共 17 项通过：生成 2 张 20 元码、新用户兑换、余额 0→20→40、重复兑换返回 409、格式错误返回 400、未知码返回 404、未登录返回 401、充值链接下发、账本里有 2 条 `redeem` 流水、后台列表显示两张码均已兑换。

**第 6 版安装包**。版本 `0.2.2-rc.3.20261204.6`，安装文件 `chengguo-ai-0.2.2-rc.3.20261204.6-win-x64-unsigned.exe`，共 319,744,567 字节，SHA-256 为 `28d9e7ff4fb850a3b00046fc64fc36fd7fab8b02723b0b9e5201636ecc3883ea`，Authenticode 状态为未签名。构建命令与第 5 版相同，一次打包成功，打包期间的包内检查全部通过。副本在工作区的 `安装包/`，与构建输出哈希一致，第 5 版文件保留。对构建目录里的 `橙果AI.exe` 运行 `smoke-installed.mjs` 通过（临时目录加内存云端，无真实网关调用和费用），云端收到了 `.6` 的版本号。未覆盖的部分：这次没有重做 NSIS 全新安装和覆盖升级（第 5 版做过）；右栏「充值」「兑换算力码」按钮没有在真实窗口里点过；冒烟脚本本身不含兑换。第 5 版没有兑换入口，内测请使用第 6 版。

**生产部署**。2026-12-04 在 `101.126.34.111` 只重建并重启 `chengguo-api`，`chengguo-pg`、共用 Caddy、bianjie、jianshou 均未动。部署前打了回退镜像标签 `chengguo-api:rollback-p7-20261204`，旧代码备份在 `/opt/chengguo/build.p7-bak`（被换下的线上目录另存为 `build.p7-replaced`），数据库备份 `/opt/chengguo/backups/pre-p7-20261204.sql.gz`（gzip 校验通过）。迁移 005 随启动自动执行。部署后验证：公网 `/v1/health` 正常；未登录的 `/v1/client/redeem`、后台算力码接口和充值链接接口均返回 401；`recharge_codes` 表存在且为 0 条；`recharge.url` 为空；管理后台已换成新构建。上传内容与线上原有版本比较，只有预期的 5 处差异（后台页面、迁移 005、`app.ts`、`billing.ts`、后台前端文件）。

回退办法：把 `chengguo-api:rollback-p7-20261204` 重新打成 `latest`，再只重启 `chengguo-api`。迁移 005 新增的是一张表，并放宽了流水类型约束，旧代码可以直接兼容，数据库不需要回退。

**尚未完成**。生产环境还没有做过真实兑换（需要管理员在后台生成一张码，再用测试账户兑换并核对余额）；发卡网链接先留空，拿到地址后在后台「设置」里填写即可，不需要再部署。

### 真实用户内测

- [ ] 一名小说作者从全新安装开始，自行激活、选技能、创建小说，至少完成一次候选稿审阅。记录首次卡住的步骤及最终产物。
- [ ] 一名 AI 漫剧作者走完故事方案、剧本、分镜、生成和交付，记录首个可用镜头、失败步骤及余额变化。
- [ ] 管理员在试用后汇总两个项目的实际消耗、失败原因、重试情况和作者反馈，按阻碍交付的程度排序。真实供应商费用需要对应账单。

本次只读检查了发行版默认云端 `https://api.orange.tokence.cn/v1/health`，返回 `ok=true`、服务名 `chengguo-cloud-api` 和版本 `0.2.0`。本轮后台和 API 改动在本机联调并随分支交付，上线部署单列。真实用户的使用理解、创作效果与生产计费留给上述两次内测验收。

给首轮内测作者发放 Windows 安装包和个人卡密。安装后打开「橙果AI 工作台」，在「首次使用 · 卡密注册」填写卡密与账户信息，点击「注册并继续激活」，再点击「激活」确认绑定。小说作者在工作台左侧填写作品名并创建小说，然后打开「官方技能」。漫剧作者从「新建 AI 漫剧」开始。管理员记录作者在哪一步首次需要帮助，以及当时作品保存到了哪一步。
