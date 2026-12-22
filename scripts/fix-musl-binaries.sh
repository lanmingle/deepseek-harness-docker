#!/bin/sh
# 在 musl (Alpine) 环境中，将 koffi 的 glibc 预编译二进制对齐为同包的 musl_x64 版本，
# 避免 gcompat 让 glibc 版 koffi.node 勉强 dlopen 后在 FFI 线程调用时触发 SIGABRT。
set -eu

for target in "$@"; do
  [ -d "$target" ] || continue
  find "$target" -type d -path "*/@koromix/koffi-*" 2>/dev/null | while read -r kdir; do
    if [ -f "$kdir/musl_x64/koffi.node" ] && [ -d "$kdir/linux_x64" ]; then
      cp -f "$kdir/musl_x64/koffi.node" "$kdir/linux_x64/koffi.node"
      echo "[fix-musl] aligned koffi binary in $kdir"
    fi
  done
done
exit 0
