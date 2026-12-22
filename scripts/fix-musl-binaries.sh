#!/bin/sh
# 在 musl (Alpine) 环境中，按架构把 koffi 的 glibc 预编译二进制对齐为同包的 musl 版本，
# 避免 gcompat 让 glibc 版 koffi.node 勉强 dlopen 后在 FFI 线程调用时触发 SIGABRT。
set -eu

for target in "$@"; do
  [ -d "$target" ] || continue
  find "$target" -type d -path "*/@koromix/koffi-*" 2>/dev/null | while read -r kdir; do
    for pair in "musl_x64 linux_x64" "musl_arm64 linux_arm64"; do
      # 拆分架构源目录与目标目录，缺失的架构自动跳过
      set -- $pair
      if [ -f "$kdir/$1/koffi.node" ] && [ -d "$kdir/$2" ]; then
        cp -f "$kdir/$1/koffi.node" "$kdir/$2/koffi.node"
        echo "[fix-musl] aligned koffi binary ($1) in $kdir"
      fi
    done
  done
done
exit 0
