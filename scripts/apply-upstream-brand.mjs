#!/usr/bin/env node
/**
 * 对指定的 DeepSeek Harness 源码工作树应用最小、可重复的橙果AI白标补丁。
 *
 * 用法：
 *   node scripts/apply-upstream-brand.mjs <deepseek-harness-git-root>
 *   node scripts/apply-upstream-brand.mjs <extracted-root> --archive <source.zip>
 * 默认仅检查并打印计划；传 --write 才会修改上游工作树。
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { copyFile, cp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PRODUCT, UPSTREAM_BASELINE } from '../packages/ent-bundle/product.js'

const args = process.argv.slice(2)
const write = args.includes('--write')
const archiveIndex = args.indexOf('--archive')
const archiveArg = archiveIndex >= 0 ? args[archiveIndex + 1] : undefined
const rootArg = args.find((arg, index) => arg !== '--write' && arg !== '--archive' && (archiveIndex < 0 || index !== archiveIndex + 1))
if (!rootArg) {
  console.error('usage: node scripts/apply-upstream-brand.mjs <deepseek-harness-root> [--archive <source.zip>] [--write]')
  process.exit(2)
}

const upstreamRoot = path.resolve(rootArg)
const productRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const productBundleSource = path.join(productRoot, 'packages/ent-bundle')
const productBundleTarget = path.join(upstreamRoot, 'packages/product/ent-bundle')

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

if (archiveArg) {
  const archive = path.resolve(archiveArg)
  const actualHash = await sha256(archive)
  if (actualHash !== UPSTREAM_BASELINE.sourceArchiveSha256) {
    throw new Error(`upstream archive mismatch: expected ${UPSTREAM_BASELINE.sourceArchiveSha256}, got ${actualHash}`)
  }
  const manifest = JSON.parse(await readFile(path.join(upstreamRoot, 'package.json'), 'utf8'))
  if (manifest.version !== '0.2.2-rc.3') throw new Error(`upstream version mismatch: ${String(manifest.version)}`)
  console.log(`verified source archive sha256: ${actualHash}`)
} else if (existsSync(path.join(upstreamRoot, '.git'))) {
  const actualCommit = execFileSync('git', ['-C', upstreamRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (actualCommit !== UPSTREAM_BASELINE.commit) {
    throw new Error(`upstream commit mismatch: expected ${UPSTREAM_BASELINE.commit}, got ${actualCommit}`)
  }
  console.log(`verified git commit: ${actualCommit}`)
} else {
  throw new Error('archive source requires --archive <source.zip> for immutable hash verification')
}

const targets = [
  {
    file: 'tsdown.config.ts',
    replacements: [
      [
        "  const packages = workspacePackageGlobs(globSync(['vendor/*/package.json', 'packages/*/*/package.json'], { cwd: import.meta.dirname }))",
        "  const packages = workspacePackageGlobs(globSync(['vendor/*/package.json', 'packages/*/*/package.json'], { cwd: import.meta.dirname }))\n    .filter(packagePath => packagePath !== 'packages/product/ent-bundle' && packagePath !== 'packages/experimental/inspector')",
      ],
    ],
  },
  {
    file: 'apps/desktop/src/project-manager.ts',
    replacements: [
      ['      createPluginProfile(this.paths.profile)', "      initProfile(this.paths.profile, [...WEB_PROFILE.bundles, '@dsh-auto-studio/ent-bundle'])"],
      ['sanitizeProfile(\'dsh\', this.paths.profile, WEB_PROFILE.bundles)', "sanitizeProfile('dsh', this.paths.profile, [...WEB_PROFILE.bundles, '@dsh-auto-studio/ent-bundle'])"],
    ],
  },
  {
    file: 'apps/cli/package.json',
    replacements: [
      ['"@deepseek-ai/dsh-web-app": "workspace:*",', '"@deepseek-ai/dsh-web-app": "workspace:*",\n    "@dsh-auto-studio/ent-bundle": "workspace:*",'],
    ],
  },
  {
    file: 'apps/desktop/scripts/package-target.ts',
    replacements: [
      [
        "    await executePreparation([\n      '--dir',\n      'apps/desktop-host',",
        "    await executePreparation([\n      '--dir',\n      'packages/product/ent-bundle',\n      'pack',\n      '--pack-destination',\n      buildPaths.packedDsh,\n    ], buildEnv, REPOSITORY_ROOT)\n    await executePreparation([\n      '--dir',\n      'apps/desktop-host',",
      ],
    ],
  },
  {
    file: 'apps/desktop/scripts/dev.ts',
    replacements: [
      ['  await preparePrimaryRuntime()', "  if (process.env.DSH_DESKTOP_SKIP_PRIMARY_RUNTIME !== '1') await preparePrimaryRuntime()"],
    ],
  },
  {
    file: 'packages/util/official-bundles/src/bundles.ts',
    replacements: [
      // ent-bundle 不放在 web profile 里，否则冒烟检查的临时 profile 也会包含它，导致 /desktop-smoke 路由拦截失败
      ["bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@dsh-auto-studio/ent-bundle']",
       "bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']"],
    ],
  },
  {
    file: 'apps/desktop/scripts/prepare-runtime.ts',
    replacements: [
      // 跳过 Electron 下载和解压：electron.exe 已在磁盘时直接复用，避免 @electron/get 联网校验 ECONNRESET
      ["import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'",
       "import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'"],
      [
        `/** Extract the target Electron distribution and return its embedded Node version. */\nasync function prepareElectron({ platform, arch }: DesktopTarget): Promise<string> {\n  const require = createRequire(import.meta.url)\n  const { version } = require('electron/package.json') as { version: string }\n  const archive = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'download:electron',\n    () => downloadArtifact({ version, platform, arch, artifactName: 'electron', cacheRoot: BUILD_PATHS.downloads }))\n  rmSync(BUILD_PATHS.electron, { recursive: true, force: true })\n  await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'extract:electron', () => extractZip(archive, { dir: BUILD_PATHS.electron }))\n  const executable = join(BUILD_PATHS.electron, platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron')\n  return execFileSync(executable, ['-p', 'process.versions.node'], {\n    encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },\n  }).trim()\n}`,
        `/** Extract the target Electron distribution and return its embedded Node version. */\nasync function prepareElectron({ platform, arch }: DesktopTarget): Promise<string> {\n  const require = createRequire(import.meta.url)\n  const { version } = require('electron/package.json') as { version: string }\n  const executable = join(BUILD_PATHS.electron, platform === 'win32' ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron')\n  // chengguo: skip download+extract when the already-extracted electron binary is present\n  if (!existsSync(executable)) {\n    const archive = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'download:electron',\n      () => downloadArtifact({ version, platform, arch, artifactName: 'electron', cacheRoot: BUILD_PATHS.downloads }))\n    rmSync(BUILD_PATHS.electron, { recursive: true, force: true })\n    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'extract:electron', () => extractZip(archive, { dir: BUILD_PATHS.electron }))\n  }\n  return execFileSync(executable, ['-p', 'process.versions.node'], {\n    encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },\n  }).trim()\n}`,
      ],
    ],
  },
  {
    file: 'apps/desktop/scripts/electron-builder-config.mjs',
    replacements: [
      ['      dshDesktopAppId: appId,', "      name: 'chengguo-ai-studio',\n      author: { name: '橙果AI' },\n      dshDesktopAppId: appId,"],
      ["protocols: [{ name: 'DeepSeek Harness', schemes: ['dsh'] }]", "protocols: [{ name: '橙果AI', schemes: ['chengguo'] }]"],
      ["productName: 'DeepSeek Harness'", "productName: '橙果AI'"],
      ["      uninstallDisplayName: '${productName}',", "      shortcutName: '橙果AI 工作台',\n      uninstallDisplayName: '${productName}',"],
      ['artifactName: `deepseek-harness-\\${version}-\\${os}-\\${arch}${output.suffix}.\\${ext}`', 'artifactName: `chengguo-ai-\\${version}-\\${os}-\\${arch}${output.suffix}.\\${ext}`'],
      ["category: 'public.app-category.developer-tools'", "category: 'public.app-category.productivity'"],
      ['DeepSeek Harness uses your microphone to transcribe speech into message drafts.', '橙果AI使用麦克风把语音转写为输入草稿。'],
      // --dir 模式不生成 NSIS 安装包，跳过编译 window-frame.dll（需要 VC++ Build Tools）
      ["      if (resolvedPlatform !== 'win32') return true\n      await promisify(execFile)('powershell.exe',",
       "      if (resolvedPlatform !== 'win32') return true\n      // chengguo: --dir builds no NSIS installer, so skip compiling the installer UI helper (needs VC++ Build Tools)\n      if (process.argv.includes('--dir')) return true\n      await promisify(execFile)('powershell.exe',"],
    ],
  },
  {
    file: 'apps/desktop/installer/uninstall.nsh',
    replacements: [
      ["  ; The installer runs an older uninstaller with /KEEP_APP_DATA when replacing it from another directory.", "  ; Electron registers this protocol for the current user on launch.\n  ReadRegStr $R0 HKCU \"Software\\Classes\\chengguo\\shell\\open\\command\" \"\"\n  ${If} $R0 == '\"$INSTDIR\\${APP_EXECUTABLE_FILENAME}\" \"%1\"'\n    DeleteRegKey HKCU \"Software\\Classes\\chengguo\"\n  ${EndIf}\n  ; The installer runs an older uninstaller with /KEEP_APP_DATA when replacing it from another directory."],
      ['  StrCpy $UnTarget "$APPDATA\\${PRODUCT_FILENAME}"\n  Call un.RemoveData', '  ; Electron stores this edition under APP_PACKAGE_NAME. The display name is shared with older products.'],
    ],
  },
  {
    file: 'apps/desktop/scripts/desktop-build-paths.mjs',
    replacements: [
      ["    unsignedArtifacts: join(root, 'unsigned-artifacts'),", "    unsignedArtifacts: target === 'win-x64' && environment.CHENGGUO_WINDOWS_OUTPUT_ROOT\n      ? join(resolve(environment.CHENGGUO_WINDOWS_OUTPUT_ROOT), target, 'unsigned-artifacts')\n      : join(root, 'unsigned-artifacts'),"],
    ],
  },
  {
    file: 'apps/desktop/scripts/smoke-packaged-runtime.ts',
    replacements: [
      // 白标后可执行文件名从 DeepSeek Harness.exe 变为 橙果AI.exe
      ["join(application, 'DeepSeek Harness.exe')", "join(application, '橙果AI.exe')"],
    ],
  },
  {
    file: 'scripts/client-build-environment.ts',
    replacements: [
      ["DSH_CLIENT_TITLE: 'DeepSeek Harness'", "DSH_CLIENT_TITLE: '橙果AI'"],
    ],
  },
  ...[
    ['de', 'Lokaler DSH-Build'],
    ['en', 'DSH Local Build'],
    ['es', 'Compilación local de DSH'],
    ['fr', 'Version locale de DSH'],
    ['ja', 'DSHローカルビルド'],
    ['pt', 'Versão local do DSH'],
    ['ru', 'Локальная сборка DSH'],
    ['zh', 'DSH 本地构建'],
  ].map(([locale, localBuildLabel]) => ({
    file: `packages/client/locale/src/locales/${locale}.ts`,
    replacements: [[`'brand.localBuild': '${localBuildLabel}'`, "'brand.localBuild': '橙果AI'"]],
  })),
  {
    file: 'apps/web/index.html',
    replacements: [
      ['<meta name="apple-mobile-web-app-title" content="DSH" />', '<meta name="apple-mobile-web-app-title" content="橙果AI" />'],
      ['<title>DSH Local Build</title>', '<title>橙果AI</title>'],
    ],
  },
  {
    file: 'apps/web/public/manifest.webmanifest',
    replacements: [
      ['"name": "DeepSeek Harness"', '"name": "橙果AI"'],
      ['"short_name": "DSH"', '"short_name": "橙果AI"'],
    ],
  },
  {
    file: 'apps/desktop/src/main.ts',
    replacements: [
      ['let focusPrimaryWindow = (): void => {}', "if (app.isPackaged) process.env.DSH_HOME ??= join(app.getPath('appData'), 'ChengguoAI', 'Harness')\nlet focusPrimaryWindow = (): void => {}"],
      ["applicationName: 'DeepSeek Harness'", "applicationName: '橙果AI'"],
      ["let windowsLanguage: string | undefined = readDesktopLocaleCache(app.getPath('userData'))", "if (app.isPackaged) process.env.CHENGGUO_DESKTOP_VERSION = app.getVersion()\nlet windowsLanguage: string | undefined = readDesktopLocaleCache(app.getPath('userData'))"],
      ["detail: formatDesktopMessage(locale.messages.aboutVersion, { version: app.getVersion() }),", "detail: `${formatDesktopMessage(locale.messages.aboutVersion, { version: app.getVersion() })}\\n基于 DeepSeek Harness 构建`,"],
      ["app.setAsDefaultProtocolClient('dsh')", "app.setAsDefaultProtocolClient('chengguo')"],
      ["url === 'dsh://open' || url === 'dsh://open/'", "url === 'chengguo://open' || url === 'chengguo://open/'"],
      ['welcomeBackend = connectDesktopWelcome(ready.url, cookie)\n        analyticsEnabled = await welcomeBackend.analyticsEnabled().catch(() => false)', 'welcomeBackend = connectDesktopWelcome(ready.url, cookie)\n        analyticsEnabled = false'],
      ["if (!reportedLaunch) { reportedLaunch = true; void track('desktop_app_launch', {}) }", 'if (!reportedLaunch) reportedLaunch = true'],
      ['stopAccount = accountBackend.watch(', 'stopAccount = false ? accountBackend.watch('],
      ['}, (enabled) => { analyticsEnabled = enabled })', '}, (enabled) => { analyticsEnabled = enabled }) : undefined'],
      ['const state = await readWelcomeState()', "const state = { loggedIn: false, hasApiKey: false, writable: false, localePreference: null, themePreference: 'system' as const }"],
      ['if (!enteredWorkspace && needsWelcome({ loggedIn: state.loggedIn, hasApiKey: state.hasApiKey })) {', 'if (false) {'],
      ['ipcMain.handle(DESKTOP_IPC.onboardingApiKey, async (event) => {\n    assertProductSender(event)\n    return (await readWelcomeState()).hasApiKey', 'ipcMain.handle(DESKTOP_IPC.onboardingApiKey, async (event) => {\n    assertProductSender(event)\n    return false'],
    ],
  },
  {
    file: 'apps/desktop/scripts/development-app.ts',
    replacements: [
      ["CFBundleURLTypes: [{ CFBundleURLName: 'DeepSeek Harness', CFBundleURLSchemes: ['dsh'], CFBundleTypeRole: 'Viewer' }]", "CFBundleURLTypes: [{ CFBundleURLName: '橙果AI', CFBundleURLSchemes: ['chengguo'], CFBundleTypeRole: 'Viewer' }]"],
    ],
  },
  {
    file: 'apps/desktop/scripts/desktop-package-environment.mjs',
    replacements: [
      ["DSH_DESKTOP_APP_ID: 'com.deepseek.harness'", "DSH_DESKTOP_APP_ID: 'ai.chengguo.desktop'"],
    ],
  },
  {
    file: 'apps/desktop/src/locale.ts',
    replacements: [
      ['DeepSeek Harness', '橙果AI'],
      ['DeepSeek', '橙果AI'],
      ['Harness', '橙果AI'],
    ],
  },
  ...['de_DE', 'en_US', 'es_ES', 'fr_FR', 'ja_JP', 'pt_BR', 'ru_RU', 'zh_CN'].map(locale => ({
    file: `apps/desktop/installer/locales/${locale}.json`,
    replacements: [['DeepSeek Harness', '橙果AI']],
  })),
]

if (!existsSync(productBundleSource)) throw new Error('product bundle source missing: packages/ent-bundle')
if (write) await cp(productBundleSource, productBundleTarget, { recursive: true, force: true })
console.log(`${write ? 'copied' : 'would copy'}: packages/product/ent-bundle`)

for (const target of targets) {
  const file = path.join(upstreamRoot, target.file)
  let source = await readFile(file, 'utf8')
  if (target.file === 'tsdown.config.ts') {
    // 早期工作树只排除了产品 bundle，重新应用时统一生成当前构建过滤器。
    source = source.replace(/^    \.filter\(packagePath => packagePath !== 'packages\/product\/ent-bundle'\)\r?\n/gm, '')
  }
  for (const [from, to] of target.replacements) {
    if (source.includes(to)) continue
    if (!source.includes(from)) throw new Error(`${target.file}: expected text not found: ${from}`)
    source = source.split(from).join(to)
  }
  if (write) await writeFile(file, source, 'utf8')
  console.log(`${write ? 'patched' : 'would patch'}: ${target.file}`)
}

const brandAssets = [
  ['product/brand/chengguo-icon.svg', 'apps/desktop/resources/icon.svg'],
  ['product/brand/chengguo-icon.svg', 'apps/desktop/resources/icon-windows.svg'],
  ['product/brand/chengguo-icon.svg', 'apps/desktop/resources/icon-macos.svg'],
  ['product/brand/chengguo-icon.png', 'apps/desktop/resources/icon.png'],
  ['product/brand/chengguo-icon.png', 'apps/desktop/resources/icon-windows.png'],
  ['product/brand/chengguo-icon.png', 'apps/desktop/resources/icon-macos.png'],
  ['product/brand/chengguo-tray.ico', 'apps/desktop/resources/tray-windows.ico'],
  ['product/brand/chengguo-icon.svg', 'apps/web/public/favicon.svg'],
  ['product/brand/chengguo-icon.svg', 'apps/web/public/favicon-dark.svg'],
  ['product/brand/chengguo-icon-180.png', 'apps/web/public/apple-touch-icon.png'],
  ['product/brand/chengguo-icon-192.png', 'apps/web/public/icon-192.png'],
  ['product/brand/chengguo-icon-512.png', 'apps/web/public/icon-512.png'],
  ['product/brand/chengguo-icon-512.png', 'apps/web/public/icon-maskable-512.png'],
]

for (const [sourceRelative, targetRelative] of brandAssets) {
  const source = path.join(productRoot, sourceRelative)
  const target = path.join(upstreamRoot, targetRelative)
  if (!existsSync(source)) throw new Error(`brand asset missing: ${sourceRelative}`)
  if (!existsSync(target)) throw new Error(`upstream asset target missing: ${targetRelative}`)
  if (write) await copyFile(source, target)
  console.log(`${write ? 'copied' : 'would copy'}: ${targetRelative}`)
}

console.log(`${PRODUCT.name} · ${PRODUCT.attribution}`)
console.log(write ? 'white-label source patch applied' : 'dry run only; pass --write to apply')

