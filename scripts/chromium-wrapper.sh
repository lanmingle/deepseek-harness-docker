#!/bin/sh
# 容器内 Chromium 启动包装：固定追加 --no-sandbox 与 --disable-dev-shm-usage 以适配容器环境
exec /usr/bin/chromium --no-sandbox --disable-dev-shm-usage "$@"
