#!/bin/sh
# 构建期入口自检：模拟空卷覆盖与容器重建，验证预装恢复及 /root 持久化链接
set -eu

export DATA_DIR=/tmp/e2e-entry-data
export DSH_INSTALL_DIR=/tmp/e2e-entry-vol
export HOME=/tmp/e2e-entry-home

cleanup() {
  rm -rf "$DATA_DIR" "$DSH_INSTALL_DIR" "$HOME"
}
trap cleanup EXIT
cleanup
mkdir -p "$DATA_DIR" "$DSH_INSTALL_DIR" "$HOME"

# 场景 1：全新空数据卷挂载，root 下有镜像初始配置，应迁移进数据卷
echo 'image-initial-git' > "$HOME/.gitconfig"
mkdir -p "$HOME/.mnemon"
echo 'image-init-mnemon' > "$HOME/.mnemon/init.txt"
/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  ver="$(cat /app/version)"
  test -f "$DSH_INSTALL_DIR/$ver/lib/node_modules/@deepseek-ai/dsh/lib/bin.js"
  test -L "$HOME/.mnemon"
  test -L "$HOME/.m2"
  test -L "$HOME/.gitconfig"
  grep -q "image-initial-git" "$HOME/.gitconfig"
  grep -q "image-init-mnemon" "$HOME/.mnemon/init.txt"
'

# 场景 2：同一容器重启，写入持久数据后保持不变
echo 'user-updated-git' > "$HOME/.gitconfig"
/usr/local/bin/docker-entrypoint.sh sh -c 'grep -q "user-updated-git" "$HOME/.gitconfig"'

# 场景 3：关键场景——模拟删除旧容器后创建全新容器（HOME 重新出现镜像层的非链接默认文件/目录，挂载同一持久数据卷）
rm -rf "$HOME"
mkdir -p "$HOME/.mnemon"
echo 'image-fresh-container-empty' > "$HOME/.gitconfig"
echo 'stale-image-file' > "$HOME/.mnemon/keep-test.txt"
rm -f "$HOME/.mnemon/user-real.txt"
# 在卷内预置用户的真实持久数据文件
mkdir -p "$DATA_DIR/home/.mnemon"
echo 'user-real-mnemon-content' > "$DATA_DIR/home/.mnemon/user-real.txt"
echo 'user-real-git-config' > "$DATA_DIR/home/.gitconfig"

/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  test -L "$HOME/.mnemon"
  test -L "$HOME/.gitconfig"
  grep -q "user-real-git-config" "$HOME/.gitconfig"
  grep -q "user-real-mnemon-content" "$HOME/.mnemon/user-real.txt"
'

# 场景 4：全新空卷但 root 下没有任何初始项，也能自动创建目录与文件并链接成功
rm -rf "$DATA_DIR" "$HOME"
mkdir -p "$HOME" "$DATA_DIR"
/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  test -L "$HOME/.gitconfig"
  test -L "$HOME/.mnemon"
  test -d "$DATA_DIR/home/.mnemon"
'

echo "entrypoint self-heal and root persistence self-check OK (all 4 scenarios)"
