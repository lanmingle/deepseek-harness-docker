#!/usr/bin/env bash
# 构建期环境门禁：验证六大语言工具链、node-pty 原生加载、Chromium 中文渲染与字体、kubectl 与 Helm
set -euo pipefail

CHECK_DIR="$(mktemp -d /tmp/env-check-XXXXXX)"
trap 'rm -rf "$CHECK_DIR"' EXIT

echo "=== [1/9] 基础命令行工具 ==="
for b in bash git curl tar jq rg fd make gcc g++ python3; do
  command -v "$b" >/dev/null || { echo "缺少命令 $b"; exit 1; }
done

echo "=== [2/9] C / C++ (gcc / g++ / cmake / ninja) ==="
printf 'int main(){return 0;}\n' | gcc -x c - -o "$CHECK_DIR/t_c"
"$CHECK_DIR/t_c"
cat > "$CHECK_DIR/t.cpp" <<'EOF'
#include <iostream>
int main() { std::cout << "cpp_中文_ok" << std::endl; return 0; }
EOF
g++ "$CHECK_DIR/t.cpp" -o "$CHECK_DIR/t_gpp"
"$CHECK_DIR/t_gpp" | grep -q "cpp_中文_ok"
cmake --version >/dev/null
ninja --version >/dev/null

echo "=== [3/9] Java (OpenJDK / javac / Maven) ==="
"$JAVA_HOME/bin/javac" -version >/dev/null
cat > "$CHECK_DIR/Hello.java" <<'EOF'
public class Hello { public static void main(String[] a) { System.out.println("java_中文_ok"); } }
EOF
"$JAVA_HOME/bin/javac" -encoding UTF-8 -d "$CHECK_DIR" "$CHECK_DIR/Hello.java"
java -cp "$CHECK_DIR" Hello | grep -q "java_中文_ok"
mvn -v >/dev/null

echo "=== [4/9] Go ==="
echo "$PATH" | tr ':' '\n' | grep -qx '/go/bin'
mkdir -p "$CHECK_DIR/gomod" && cd "$CHECK_DIR/gomod"
cat > go.mod <<'EOF'
module example.com/check

go 1.24
EOF
cat > main.go <<'EOF'
package main
import "fmt"
func main() { fmt.Println("go_ok") }
EOF
go build -o "$CHECK_DIR/t_go" .
"$CHECK_DIR/t_go" | grep -q "go_ok"
cd "$CHECK_DIR"

echo "=== [5/9] Node / npm / pnpm / node-pty ==="
node -v >/dev/null
npm -v >/dev/null
pnpm --version >/dev/null
if [ ! -d /app/node_modules/node-pty ]; then
  echo "缺少 /app/node_modules/node-pty，PTY 探测无法执行"
  exit 1
fi
echo "测试 node-pty 原生模块加载与创建伪终端: /app/node_modules/node-pty"
(
  cd /app && node --input-type=module -e "import { createRequire } from 'node:module'; const req = createRequire('/app/package.json'); const pty = req('node-pty'); const p = pty.spawn('/bin/sh',['-c','echo pty_native_ok'], {name:'xterm', cols:80, rows:24}); let s=''; p.onData(d=>s+=d); p.onExit(e=>{ setTimeout(()=>{ if(e.exitCode===0 && s.includes('pty_native_ok')) process.exit(0); process.exit(1); },200); }); setTimeout(()=>process.exit(1),8000);"
)

echo "=== [6/9] Python / pip / venv / uv ==="
python3 -m venv "$CHECK_DIR/venv"
"$CHECK_DIR/venv/bin/python" -m pip install --quiet --no-cache-dir --index-url "${PIP_INDEX_URL}" six
"$CHECK_DIR/venv/bin/python" -c "import six; print('python_中文_ok')" | grep -q "python_中文_ok"
python3 -m pip install --dry-run --quiet --no-cache-dir six
uv --version >/dev/null
pytest --version >/dev/null || python3 -m pytest --version >/dev/null

echo "=== [7/9] Rust / Cargo / rustfmt / clippy ==="
printf 'fn main(){println!("rust_ok");}\n' > "$CHECK_DIR/t.rs"
rustc "$CHECK_DIR/t.rs" -o "$CHECK_DIR/t_rust"
"$CHECK_DIR/t_rust" | grep -q "rust_ok"
cargo --version >/dev/null
rustfmt --version >/dev/null
cargo clippy --version >/dev/null

echo "=== [8/9] 内置浏览器 Chromium / 中文字体 ==="
chromium --version >/dev/null
timeout 40 /usr/local/bin/chromium --headless --disable-gpu --no-sandbox --disable-dev-shm-usage --screenshot="$CHECK_DIR/cn.png" "data:text/html;charset=utf-8,<html><body style='font-size:40px'>中文渲染测试 OK</body></html>" >/dev/null 2>&1
test -s "$CHECK_DIR/cn.png"
[ "$(stat -c%s "$CHECK_DIR/cn.png")" -gt 2000 ]
fc-list :lang=zh > "$CHECK_DIR/zh-fonts.txt"
[ -s "$CHECK_DIR/zh-fonts.txt" ]

echo "=== [9/9] Kubernetes 与 Helm 客户端自检 ==="
kubectl version --client >/dev/null
helm version --short >/dev/null

echo "全部保留语言、内置浏览器、中文字体、kubectl 与 Helm 环境自检通过！"
