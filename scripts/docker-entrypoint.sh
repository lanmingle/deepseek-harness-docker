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
if [ -n "$PRESET_VER" ] && [ -d "$PRESET_SRC" ] && [ ! -f "$PRESET_DST/lib/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then
  echo "[entrypoint] 检测到预装 DSH $PRESET_VER 在运行目录缺失，从镜像预装副本恢复..."
  mkdir -p "$PRESET_DST"
  cp -a "$PRESET_SRC/." "$PRESET_DST/"
  if [ -f /usr/local/bin/fix-musl-binaries.sh ]; then
    sh /usr/local/bin/fix-musl-binaries.sh "$DSH_INSTALL_DIR" || true
  fi
  echo "[entrypoint] 预装版本 $PRESET_VER 恢复完成"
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
      rm -rf "$link"
    fi
  else
    # 卷内尚无该目录：若 root 下有初始内容则迁移入卷，否则新建
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      mkdir -p "$(dirname "$target")"
      if ! mv "$link" "$target" 2>/dev/null; then
        mkdir -p "$target"
        cp -a "$link/." "$target/" 2>/dev/null || true
        rm -rf "$link"
      fi
    else
      mkdir -p "$target"
    fi
  fi
  ln -sfn "$target" "$link"
}

link_root_file() {
  name="$1"
  target="$DATA_DIR/home/$name"
  link="$HOME_DIR/$name"
  if [ -e "$target" ]; then
    # 卷内持久文件已存在：仅删除新容器带来的非链接初始文件，保留卷内文件
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      rm -f "$link"
    fi
  else
    # 卷内尚无该文件：迁移初始文件或新建空文件
    if [ -e "$link" ] && [ ! -L "$link" ]; then
      mkdir -p "$(dirname "$target")"
      if ! mv "$link" "$target" 2>/dev/null; then
        cp -a "$link" "$target" 2>/dev/null || touch "$target"
        rm -f "$link"
      fi
    else
      mkdir -p "$(dirname "$target")"
      touch "$target"
    fi
  fi
  ln -sfn "$target" "$link"
}

for d in .m2 .ssh .config .local .mnemon .cache .npm .docker; do
  link_root_dir "$d" || true
done

for f in .gitconfig .npmrc .bash_history; do
  link_root_file "$f" || true
done

# 修正 SSH 权限，避免 SSH 客户端拒绝使用
chmod 700 "$DATA_DIR/home/.ssh" 2>/dev/null || true
chmod 700 "$HOME_DIR/.ssh" 2>/dev/null || true
find "$DATA_DIR/home/.ssh" -type f -name 'id_*' ! -name '*.pub' -exec chmod 600 {} + 2>/dev/null || true
chmod 600 "$HOME_DIR/.ssh/authorized_keys" 2>/dev/null || true

exec "$@"
