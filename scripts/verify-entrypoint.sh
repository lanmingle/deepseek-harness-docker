#!/bin/sh
# 构建期入口门禁：以空卷、容器重建、mv/cp 失败与半残预装目录 6 个场景验证 docker-entrypoint.sh 的预装自愈与 /root 持久化
set -eu

export DATA_DIR=/tmp/e2e-entry-data
export DSH_INSTALL_DIR=/tmp/e2e-entry-vol
export HOME=/tmp/e2e-entry-home

STUB_DIR=""
cleanup() {
  rm -rf "$DATA_DIR" "$DSH_INSTALL_DIR" "$HOME"
  if [ -n "$STUB_DIR" ]; then
    rm -rf "$STUB_DIR"
  fi
}
trap cleanup EXIT
cleanup
mkdir -p "$DATA_DIR" "$DSH_INSTALL_DIR" "$HOME"

# 场景 1：空数据卷首次启动，root 下镜像初始配置应迁入卷并建立软链
echo 'image-initial-git' > "$HOME/.gitconfig"
mkdir -p "$HOME/.mnemon"
echo 'image-init-mnemon' > "$HOME/.mnemon/init.txt"
/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  ver="$(cat /app/version | tr -d " \r\n")"
  test -f "$DSH_INSTALL_DIR/$ver/lib/node_modules/@deepseek-ai/dsh/lib/bin.js"
  test -f "$DSH_INSTALL_DIR/$ver/lib/node_modules/@deepseek-ai/dsh/package.json"
  test -L "$HOME/.mnemon"
  test -L "$HOME/.m2"
  test -L "$HOME/.gitconfig"
  grep -q "image-initial-git" "$HOME/.gitconfig"
  grep -q "image-init-mnemon" "$HOME/.mnemon/init.txt"
'

# 场景 2：同容器重启，已写入的持久数据保持不变
echo 'user-updated-git' > "$HOME/.gitconfig"
/usr/local/bin/docker-entrypoint.sh sh -c 'grep -q "user-updated-git" "$HOME/.gitconfig"'

# 场景 3：删除旧容器后重建并挂载同一数据卷（HOME 重现镜像层默认文件/目录），卷内用户数据必须优先
rm -rf "$HOME"
mkdir -p "$HOME/.mnemon"
echo 'image-fresh-container-empty' > "$HOME/.gitconfig"
echo 'stale-image-file' > "$HOME/.mnemon/keep-test.txt"
rm -f "$HOME/.mnemon/user-real.txt"
# 卷内预置用户真实持久数据，用于验证不被镜像层同名内容覆盖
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

# 场景 4：全新空卷且 root 下无初始项，也应创建目录/文件并链接成功
rm -rf "$DATA_DIR" "$HOME"
mkdir -p "$HOME" "$DATA_DIR"
/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  test -L "$HOME/.gitconfig"
  test -L "$HOME/.mnemon"
  test -d "$DATA_DIR/home/.mnemon"
'

# 构造 mv/cp 失败桩：mv 涉及 $HOME 或 /root 一律失败（模拟跨设备 EXDEV），
# cp 在 STUB_FAIL_CP=1 时对涉及 $HOME 的复制失败，其余调用透传真实命令
STUB_DIR="$(mktemp -d /tmp/e2e-entry-stub-XXXXXX)"
REAL_MV="$(command -v mv)"
REAL_CP="$(command -v cp)"
cat > "$STUB_DIR/mv" <<EOF
#!/bin/sh
for arg in "\$@"; do
  case "\$arg" in
    *e2e-entry-home*|/root|/root/*) exit 1 ;;
  esac
done
exec "$REAL_MV" "\$@"
EOF
cat > "$STUB_DIR/cp" <<EOF
#!/bin/sh
if [ "\${STUB_FAIL_CP:-0}" = "1" ]; then
  for arg in "\$@"; do
    case "\$arg" in
      *e2e-entry-home*) exit 1 ;;
    esac
  done
fi
exec "$REAL_CP" "\$@"
EOF
chmod +x "$STUB_DIR/mv" "$STUB_DIR/cp"

# 场景 5：迁移/复制失败时入口必须非零退出，源文件原样保留且不遗留半成品目标
rm -rf "$DATA_DIR" "$HOME"
mkdir -p "$HOME" "$DATA_DIR"
echo 'precious-git-config' > "$HOME/.gitconfig"
mkdir -p "$HOME/.m2"
echo 'precious-m2-settings' > "$HOME/.m2/settings.xml"
if PATH="$STUB_DIR:$PATH" STUB_FAIL_CP=1 /usr/local/bin/docker-entrypoint.sh true; then
  echo "场景 5 失败：复制失败时入口不应返回 0" >&2
  exit 1
fi
if [ ! -f "$HOME/.gitconfig" ] || [ -L "$HOME/.gitconfig" ] || ! grep -q 'precious-git-config' "$HOME/.gitconfig"; then
  echo "场景 5 失败：复制失败后原始 .gitconfig 丢失或被篡改" >&2
  exit 1
fi
if [ ! -d "$HOME/.m2" ] || [ -L "$HOME/.m2" ] || ! grep -q 'precious-m2-settings' "$HOME/.m2/settings.xml"; then
  echo "场景 5 失败：复制失败后原始 .m2 目录丢失或被篡改" >&2
  exit 1
fi
if [ -e "$DATA_DIR/home/.m2" ]; then
  echo "场景 5 失败：复制失败后遗留了半成品持久目录" >&2
  exit 1
fi

# 场景 6：半残预装目录（仅伪造 bin.js、缺 package.json）须被镜像预装副本完整原子替换
ver="$(cat /app/version | tr -d ' \r\n')"
rm -rf "$DSH_INSTALL_DIR/$ver"
fake_lib="$DSH_INSTALL_DIR/$ver/lib/node_modules/@deepseek-ai/dsh/lib"
mkdir -p "$fake_lib"
echo 'fake-incomplete-bin' > "$fake_lib/bin.js"
/usr/local/bin/docker-entrypoint.sh sh -c '
  set -e
  ver="$(cat /app/version | tr -d " \r\n")"
  pkg="$DSH_INSTALL_DIR/$ver/lib/node_modules/@deepseek-ai/dsh"
  test -f "$pkg/lib/bin.js"
  test -f "$pkg/package.json"
  if grep -q "fake-incomplete-bin" "$pkg/lib/bin.js"; then
    echo "半残预装目录未被完整替换" >&2
    exit 1
  fi
'

echo "entrypoint self-heal and root persistence self-check OK (all 6 scenarios)"
