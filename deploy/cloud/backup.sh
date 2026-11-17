#!/bin/sh
# 每日数据库备份，保留 14 天。由 root 的 crontab 调用。
set -eu
dir=/opt/chengguo/backups
mkdir -p "$dir"
docker exec chengguo-pg pg_dump -U chengguo -d chengguo --no-owner | gzip > "$dir/chengguo-$(date +%Y%m%d-%H%M%S).sql.gz"
find "$dir" -name 'chengguo-*.sql.gz' -mtime +14 -delete
