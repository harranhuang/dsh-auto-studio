#!/bin/sh
# 启动隔离的开发实例（web profile，端口默认 3081）。
set -e
HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$HERE/dev-env.sh"

mkdir -p "$DSH_DEV_WORKSPACE"
cd "$DSH_DEV_WORKSPACE"
exec node "$DSH_DEV_CLI" web --no-open --port "${DSH_DEV_PORT:-3081}"
