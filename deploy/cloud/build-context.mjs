#!/usr/bin/env node
/**
 * 生成云端镜像的构建上下文 deploy/cloud/build/：
 *   package.json   只含运行依赖（去掉 devDependencies 与脚本）
 *   src/ migrations/  API 源码（Node 24 直接运行 .ts）
 *   admin/         管理员后台构建产物（需先 vite build）
 *
 * 用法：node deploy/cloud/build-context.mjs
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..')
const api = path.join(root, 'services', 'cloud-api')
const adminDist = path.join(root, 'apps', 'admin', 'dist')
const out = path.join(here, 'build')

if (!existsSync(path.join(adminDist, 'index.html'))) {
  console.error('apps/admin/dist 不存在：先运行 vite build')
  process.exit(1)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const pkg = JSON.parse(readFileSync(path.join(api, 'package.json'), 'utf8'))
const runtime = { name: pkg.name, version: pkg.version, private: true, type: 'module', engines: pkg.engines, dependencies: pkg.dependencies }
writeFileSync(path.join(out, 'package.json'), `${JSON.stringify(runtime, null, 2)}\n`)
cpSync(path.join(api, 'src'), path.join(out, 'src'), { recursive: true })
cpSync(path.join(api, 'migrations'), path.join(out, 'migrations'), { recursive: true })
cpSync(adminDist, path.join(out, 'admin'), { recursive: true })
cpSync(path.join(here, 'Dockerfile'), path.join(out, 'Dockerfile'))
console.log(`build context ready: ${path.relative(root, out)} (v${pkg.version})`)
