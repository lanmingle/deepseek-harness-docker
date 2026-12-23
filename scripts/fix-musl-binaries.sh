#!/bin/sh
# 在 musl (Alpine) 环境中，按架构把 koffi 的 glibc 预编译二进制对齐为同包的 musl 版本，
# 避免 gcompat 让 glibc 版 koffi.node 勉强 dlopen 后在 FFI 线程调用时触发 SIGABRT。
# 采用同目录临时文件 + mv 原子替换，不修改被硬链接的 pnpm store 原始 blob。
set -eu

all_targets="$*"
tmp_list="$(mktemp)"
trap 'rm -f "$tmp_list"' EXIT

for target in "$@"; do
  [ -d "$target" ] || continue
  # -L 兼容 pnpm 的软链布局；个别断链报错由 2>/dev/null 抑制，仍按已发现结果对齐
  find -L "$target" -type d -path "*/@koromix/koffi-*" 2>/dev/null >> "$tmp_list" || true
done

fixed=0
while IFS= read -r kdir; do
  [ -n "$kdir" ] || continue
  for pair in "musl_x64 linux_x64" "musl_arm64 linux_arm64"; do
    # 拆分架构源目录与目标目录，缺失的架构自动跳过
    set -- $pair
    src="$kdir/$1/koffi.node"
    dst_dir="$kdir/$2"
    if [ -f "$src" ] && [ -d "$dst_dir" ]; then
      tmp="$dst_dir/.koffi.node.tmp.$$"
      if ! cp -f "$src" "$tmp"; then
        rm -f "$tmp"
        echo "[fix-musl] 复制 musl koffi 临时文件失败: $src" >&2
        exit 1
      fi
      if ! chmod 755 "$tmp"; then
        rm -f "$tmp"
        echo "[fix-musl] 设置 koffi 临时文件权限失败: $tmp" >&2
        exit 1
      fi
      if ! mv -f "$tmp" "$dst_dir/koffi.node"; then
        rm -f "$tmp"
        echo "[fix-musl] 原子替换 koffi 目标失败: $dst_dir/koffi.node" >&2
        exit 1
      fi
      fixed=$((fixed + 1))
      echo "[fix-musl] aligned koffi binary ($1) in $kdir"
    fi
  done
done < "$tmp_list"

if [ "${KOFFI_REQUIRE_MATCH:-0}" = "1" ] && [ "$fixed" -eq 0 ]; then
  echo "[fix-musl] 未在目标目录中找到可对齐的 koffi 二进制: $all_targets" >&2
  exit 1
fi
echo "[fix-musl] 对齐完成，共替换 $fixed 处 koffi 二进制"
exit 0
