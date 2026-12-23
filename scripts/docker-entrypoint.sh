#!/bin/sh
# 容器入口：恢复预装 DSH、把 /root 持久化项链接到 /data/home 后启动主进程
set -eu

DATA_DIR="${DATA_DIR:-/data}"
APP_DIR="${APP_DIR:-/app}"
DSH_INSTALL_DIR="${DSH_INSTALL_DIR:-/usr/local/opt/dsh}"
HOME_DIR="${HOME:-/root}"

mkdir -p "$DATA_DIR" "$DATA_DIR/envs" "$DATA_DIR/backups/envs" "$DATA_DIR/backups/tool-configs" \
  "$DATA_DIR/cache" "$DATA_DIR/logs" "$DATA_DIR/home" "$DSH_INSTALL_DIR" /work

# 挂载卷或宿主目录覆盖 /usr/local/opt/dsh 时，自动从镜像内置预装目录补齐预装版本
PRESET_VER="$(cat "$APP_DIR/version" 2>/dev/null | tr -d ' \r\n' || true)"
PRESET_SRC="$APP_DIR/preset-dsh/$PRESET_VER"
PRESET_DST="$DSH_INSTALL_DIR/$PRESET_VER"
PRESET_DSH_REL="lib/node_modules/@deepseek-ai/dsh"
if [ -n "$PRESET_VER" ] && [ -f "$PRESET_SRC/$PRESET_DSH_REL/lib/bin.js" ] && [ -f "$PRESET_SRC/$PRESET_DSH_REL/package.json" ]; then
  if [ ! -f "$PRESET_DST/$PRESET_DSH_REL/lib/bin.js" ] || [ ! -f "$PRESET_DST/$PRESET_DSH_REL/package.json" ]; then
    echo "[entrypoint] 检测到预装 DSH $PRESET_VER 在运行目录缺失或残缺，从镜像预装副本原子恢复..."
    PRESET_TMP="$DSH_INSTALL_DIR/.preset-restore-$$"
    rm -rf "$PRESET_TMP"
    if ! mkdir -p "$PRESET_TMP"; then
      echo "[entrypoint] 创建预装恢复临时目录失败: $PRESET_TMP" >&2
      exit 1
    fi
    if ! cp -a "$PRESET_SRC/." "$PRESET_TMP/."; then
      rm -rf "$PRESET_TMP"
      echo "[entrypoint] 复制预装副本失败: $PRESET_SRC" >&2
      exit 1
    fi
    if [ -f /usr/local/bin/fix-musl-binaries.sh ]; then
      if ! sh /usr/local/bin/fix-musl-binaries.sh "$PRESET_TMP"; then
        rm -rf "$PRESET_TMP"
        echo "[entrypoint] 预装副本 koffi musl 对齐失败，终止启动" >&2
        exit 1
      fi
    fi
    if [ -e "$PRESET_DST" ] || [ -L "$PRESET_DST" ]; then
      # 旧残目录挪为隐藏的 .incomplete 名称后再让新副本就位，避免半成品目录混用
      PRESET_OLD="$DSH_INSTALL_DIR/.incomplete-$PRESET_VER-$$"
      if mv "$PRESET_DST" "$PRESET_OLD" 2>/dev/null; then
        if ! rm -rf "$PRESET_OLD"; then
          echo "[entrypoint] 警告: 清理旧残缺目录失败: $PRESET_OLD" >&2
        fi
      elif ! rm -rf "$PRESET_DST"; then
        rm -rf "$PRESET_TMP"
        echo "[entrypoint] 无法移走残缺预装目录: $PRESET_DST" >&2
        exit 1
      fi
    fi
    if ! mv "$PRESET_TMP" "$PRESET_DST"; then
      rm -rf "$PRESET_TMP"
      echo "[entrypoint] 预装版本落位失败: $PRESET_DST" >&2
      exit 1
    fi
    echo "[entrypoint] 预装版本 $PRESET_VER 恢复完成"
  fi
fi

# 将 root 下运行时写入的数据项链接到 /data/home 持久化
# 核心铁律：数据卷内已有持久数据时绝对优先保留，绝不用新容器镜像层的默认文件覆盖卷内数据
link_root_dir() {
  name="$1"
  target="$DATA_DIR/home/$name"
  link="$HOME_DIR/$name"
  if [ -d "$target" ]; then
    # 卷内持久目录已存在：仅移除新容器带来的非链接初始目录，保留卷内数据
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      if ! rm -rf "$link"; then
        echo "[entrypoint] 移除初始目录失败: $link" >&2
        return 1
      fi
    fi
  else
    # 卷内尚无该目录：若 root 下有初始内容则迁移入卷，否则新建
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      if ! mkdir -p "$(dirname "$target")"; then
        echo "[entrypoint] 创建持久目录父路径失败: $(dirname "$target")" >&2
        return 1
      fi
      if ! mv "$link" "$target" 2>/dev/null; then
        # 跨设备或移动失败：完整复制成功后才删除原目录，复制失败保留原目录原样
        if ! mkdir -p "$target"; then
          echo "[entrypoint] 创建持久目录失败: $target" >&2
          return 1
        fi
        if ! cp -a "$link/." "$target/"; then
          rm -rf "$target"
          echo "[entrypoint] 复制初始目录到持久卷失败，保留原目录: $link" >&2
          return 1
        fi
        if ! rm -rf "$link"; then
          echo "[entrypoint] 复制完成但移除原目录失败: $link" >&2
          return 1
        fi
      fi
    else
      if ! mkdir -p "$target"; then
        echo "[entrypoint] 创建持久目录失败: $target" >&2
        return 1
      fi
    fi
  fi
  if ! ln -sfn "$target" "$link"; then
    echo "[entrypoint] 创建持久目录链接失败: $link -> $target" >&2
    return 1
  fi
  return 0
}

link_root_file() {
  name="$1"
  target="$DATA_DIR/home/$name"
  link="$HOME_DIR/$name"
  if [ -e "$target" ]; then
    # 卷内持久文件已存在：仅删除新容器带来的非链接初始文件，保留卷内文件
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      if ! rm -f "$link"; then
        echo "[entrypoint] 移除初始文件失败: $link" >&2
        return 1
      fi
    fi
  else
    # 卷内尚无该文件：迁移初始文件或新建空文件
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      if ! mkdir -p "$(dirname "$target")"; then
        echo "[entrypoint] 创建持久文件父路径失败: $(dirname "$target")" >&2
        return 1
      fi
      if ! mv "$link" "$target" 2>/dev/null; then
        # 复制成功后才删除原文件；复制失败清理半成品并保留原文件，绝不先 touch 空占位
        if ! cp -a "$link" "$target"; then
          rm -f "$target"
          echo "[entrypoint] 复制初始文件到持久卷失败，保留原文件: $link" >&2
          return 1
        fi
        if ! rm -f "$link"; then
          echo "[entrypoint] 复制完成但移除原文件失败: $link" >&2
          return 1
        fi
      fi
    else
      if ! mkdir -p "$(dirname "$target")"; then
        echo "[entrypoint] 创建持久文件父路径失败: $(dirname "$target")" >&2
        return 1
      fi
      if ! touch "$target"; then
        echo "[entrypoint] 创建空持久文件失败: $target" >&2
        return 1
      fi
    fi
  fi
  if ! ln -sfn "$target" "$link"; then
    echo "[entrypoint] 创建持久文件链接失败: $link -> $target" >&2
    return 1
  fi
  return 0
}

# 直接调用而非放入 if/|| 条件上下文，函数返回非零时由 set -e 中止启动，绝不在持久化失败后继续拉起主进程
for d in .m2 .ssh .config .local .mnemon .cache .npm .docker; do
  link_root_dir "$d"
done

for f in .gitconfig .npmrc .bash_history; do
  link_root_file "$f"
done

# 修正 SSH 权限，避免 SSH 客户端拒绝使用
chmod 700 "$DATA_DIR/home/.ssh" 2>/dev/null || true
chmod 700 "$HOME_DIR/.ssh" 2>/dev/null || true
find "$DATA_DIR/home/.ssh" -type f -name 'id_*' ! -name '*.pub' -exec chmod 600 {} + 2>/dev/null || true
chmod 600 "$HOME_DIR/.ssh/authorized_keys" 2>/dev/null || true

exec "$@"
