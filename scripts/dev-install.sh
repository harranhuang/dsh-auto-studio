#!/bin/sh
# 把 packages/ent-bundle 安装到隔离 home 的 web profile（不碰日常 DSH）。
set -e
HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
. "$HERE/dev-env.sh"

BUNDLE="$(CDPATH= cd -- "$HERE/.." && pwd)/packages/ent-bundle"
node "$DSH_DEV_CLI" plugin --profile web add "file:$BUNDLE"
