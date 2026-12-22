#!/bin/sh
# 容器内 Chromium 启动包装：补充禁用沙箱与 /dev/shm 参数以适配容器环境
exec /usr/bin/chromium --no-sandbox --disable-dev-shm-usage "$@"
