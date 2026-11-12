#!/bin/sh
# 开发环境变量（macOS 本机）。用法：. scripts/dev-env.sh
#
# 这套路径已验证于 2026-11-13：
#   Node 24.22.3（官方版，npmmirror 镜像）+ pnpm 11.28.5 + DSH CLI 0.2.2-rc.2
# 不要用桌面应用内置的 Electron/Node 跑 npm 安装的 DSH：它的 hardened runtime
# 与 npm 预编译原生模块 Team ID 不同，会报 "different Team IDs"。

export DSH_DEV_HOME="${DSH_DEV_HOME:-$HOME/dsh-dev/home}"
export DSH_DEV_NODE="${DSH_DEV_NODE:-$HOME/dsh-dev/node-v24.22.3-darwin-arm64/bin/node}"
export DSH_DEV_CLI="${DSH_DEV_CLI:-$HOME/dsh-dev/cli/node_modules/@deepseek-ai/dsh/lib/bin.js}"

export DSH_HOME="$DSH_DEV_HOME"
export PATH="$HOME/dsh-dev/bin:$PATH"

# 供脚本/命令使用
export DSH_DEV_WORKSPACE="${DSH_DEV_WORKSPACE:-$HOME/dsh-dev/workspace}"
