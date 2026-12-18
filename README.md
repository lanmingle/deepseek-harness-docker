# dsh-admin

DeepSeek Harness（DSH）管理版 Docker 镜像，仅支持 `admin` 变体：

```
registry.lanaqi.com/containers/dsh-admin:latest
```

镜像基于 `node:26.15-alpine3.25` 构建，预装最新 DSH（`@deepseek-ai/dsh@next`）到 `/usr/local/opt/dsh`，通过 `CMD ["node", "/app/manager/index.js"]` 启动管理服务，提供 DSH 版本安装/切换、npm 源配置、进程托管与反向代理。

## 构建内容

- **基础镜像与源**：构建阶段和运行阶段均使用 `node:26.15-alpine3.25`；通过 `COPY ./repositories /etc/apk/repositories` 使用仓库内置的华为云 Alpine 3.25 源（main + community）。
- **npm 源**：两个阶段均设置 `NPM_CONFIG_REGISTRY`，默认 `https://registry.npmmirror.com`，可通过 `--build-arg NPM_REGISTRY=<源地址>` 覆盖。
- **阶段 1（dsh-builder）**：
  - `apk add --no-cache python3 make g++`；
  - 写入 `/root/.npmrc`：`allow-scripts=node-pty`；
  - 以 `npm_config_build_from_source=true` 执行 `npm install -g --prefix /usr/local/opt/dsh --no-audit --no-fund @deepseek-ai/dsh@next`，在 Alpine（musl）下从源码编译 `node-pty`。
- **阶段 2（运行镜像）**：
  - 环境变量：`LANG=C.UTF-8`、`LC_ALL=C.UTF-8`、`CHROME_BIN=/usr/bin/chromium`、`EGO_LINUX_CHROME=/usr/bin/chromium`、`PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium`；
  - 构建参数 `DEV_TOOLS=admin`（仅支持 `admin`，传入其他值会构建失败）；
  - 从 `/app/.build-variants` 读取 `admin` 行：第二列执行 `apk add`，第三列执行 `npm install -g`（`pnpm`），第四列为 `1` 时安装 `uv`；
  - 从构建阶段复制 `/usr/local/opt/dsh`；
  - 将预装 DSH 的实际版本写入 `/tmp/app_version.env`（`APP_VERSION=<版本>`）；
  - 复制 `proxy/` 与 `manager/`，并分别执行 `npm install --omit=dev --no-audit --no-fund`；
  - 通过 `CMD ["node", "/app/manager/index.js"]` 启动管理服务，暴露端口 `3080`。

## 目录结构

```
.
├── Dockerfile            # node:26.15-alpine3.25 多阶段构建（仅 admin 变体）
├── .build-variants       # admin 变体依赖清单（Alpine 包、npm 全局包、uv 标记）
├── repositories          # Alpine 3.25 源配置（华为云镜像）
├── proxy/                # HTTP/WS 反向代理、压缩改写、launch-token 模块
└── manager/              # 管理服务：管理页面、版本安装/切换、npm 源配置、DSH 进程托管
```

## 预装内容

完整包清单见 `.build-variants` 的 `admin` 行，主要包括：

- **运行时与包管理**：Node.js 26、npm、`pnpm`、`@jackwener/opencli`、`uv`、DSH `@next`、`python3`、`py3-pip`、`py3-pytest`。
- **语言与构建**：`rust`、`cargo`、`go`、`openjdk25-jdk`、`maven`、`gradle`、`build-base`、`clang23`、`lld23`、`cmake`、`samurai`、`pkgconf`、`autoconf`、`automake`、`libtool`、`bison`、`flex`、`gettext`、`patch`、`python3-dev`、`linux-headers`。
- **CLI 与运维**：`git`、`git-lfs`、`glab`、`github-cli`、`docker-cli`、`docker-cli-compose`、`docker-cli-buildx`、`kubectl`、`kubectl-bash-completion`、`openssh-client-default`、`curl`、`wget`、`nano`、`jq`、`yq-go`、`vim`、`neovim`、`less`、`file`、`shellcheck`、`ruff`、`ripgrep`、`fd`、`fzf`、`bat`、`httpie`、`aria2`、`ffmpeg`、`rsync`、`xz`、`bzip2`、`zstd`、`7zip`、`unzip`、`zip`、`ca-certificates`、`openssl`、`bash`、`bash-completion`、`tzdata`、`coreutils`、`findutils`、`grep`、`sed`、`gawk`、`diffutils`、`procps-ng`、`htop`、`tmux`、`tree`。
- **调试与网络**：`gdb`、`strace`、`lsof`、`iproute2`、`bind-tools`、`iputils`、`netcat-openbsd`、`socat`、`tcpdump`、`iperf3`、`nmap`。
- **中文字体**：`fontconfig`、`font-noto-cjk`、`font-noto-emoji`、`font-dejavu`、`font-liberation`、`font-wqy-zenhei`；可用 `fc-list :lang=zh` 查看。
- **浏览器测试**：`xvfb`、`xauth`、`xvfb-run`、`chromium`（`/usr/bin/chromium`，并创建 `/usr/bin/google-chrome`、`/usr/bin/google-chrome-stable` 软链）、`chromium-chromedriver`、`mesa-gbm`、`mesa-dri-gallium`、`mesa-egl`、`mesa-gl`、`mesa-gles`、`nss`、`alsa-lib`、`cups-libs`、`libxkbcommon`、`xkeyboard-config`。

## 管理服务

- 预装最新 DSH（`@next`），容器启动后自动拉起 DSH。
- 管理台：`/__admin/`，可查看 `@deepseek-ai/dsh` 版本与 dist-tag，并在页面安装/切换版本（SSE 输出进度日志）、配置 npm 源、一键重启 DSH。
- npm 源优先级：**页面配置 > 环境变量 `NPM_CONFIG_REGISTRY` > 默认值 `https://registry.npmmirror.com`**。
- 运行期安装其他版本 DSH 时携带 `--allow-scripts=node-pty` 与 `npm_config_build_from_source=true`，在容器内从源码编译 `node-pty`。
- 反向代理：DSH 监听容器内 `127.0.0.1:3079`，管理服务对外监听 `0.0.0.0:3080`，转发 HTTP/WebSocket，并处理 `crypto.randomUUID` polyfill、`isLoopbackHostname` 改写、`Origin` 对齐、压缩响应改写与可选 HTTP Basic Auth。

## 构建

```bash
cd deepseek-harness-docker

docker build -t registry.lanaqi.com/containers/dsh-admin:latest .
```

构建参数：

| 参数 | 默认值 | 说明 |
|---|---|---|
| `NPM_REGISTRY` | `https://registry.npmmirror.com` | 构建阶段与运行镜像内的 npm 源 |
| `DEV_TOOLS` | `admin` | 仅支持 `admin`，其他值会构建失败 |

构建阶段会从 npm 安装 `@deepseek-ai/dsh@next` 并从源码编译 `node-pty`，首次构建耗时较长属正常现象。

## 运行

```bash
docker run -d \
  --name dsh-admin \
  -p 3080:3080 \
  -v dsh-data:/root/.dsh \
  -v dsh-install:/usr/local/opt/dsh \
  --restart unless-stopped \
  registry.lanaqi.com/containers/dsh-admin:latest

# 查看日志
docker logs -f dsh-admin

# 停止 / 删除（命名卷中的数据保留）
docker stop dsh-admin
docker rm dsh-admin
```

## 访问

- 管理台：`http://127.0.0.1:3080/__admin/`
- DSH 界面（就绪后）：`http://127.0.0.1:3080/`
- 局域网访问：`http://<服务器局域网IP>:3080/`
- WebSocket 实时通道由管理服务转发（`/api/events.mux`、`/api/events.host`）。

## 环境变量

运行时可通过 `docker run -e` 设置：

| 环境变量 | 含义 | 默认值 |
|---|---|---|
| `DSH_PORT` | DSH 在容器内监听的端口（绑定 `127.0.0.1`） | `3079` |
| `PROXY_PORT` | 管理服务/代理对外监听端口 | `3080` |
| `NPM_CONFIG_REGISTRY` | 管理页「npm 源」默认值（页面已配置时以页面为准） | `https://registry.npmmirror.com` |
| `DSH_INSTALL_DIR` | DSH 安装目录（页面安装的 DSH 与 `manager/state.json` 保存在此） | `/usr/local/opt/dsh` |
| `PROXY_USERNAME` | Basic Auth 用户名（与 `PROXY_PASSWORD` 同时设置才启用） | 空（不启用） |
| `PROXY_PASSWORD` | Basic Auth 密码（与 `PROXY_USERNAME` 同时设置才启用） | 空（不启用） |

> `DSH_PORT` 与 `PROXY_PORT` 必须不同，同一端口只能被一个进程监听。

镜像内置环境变量（Dockerfile 设置）：

| 环境变量 | 值 |
|---|---|
| `NPM_CONFIG_REGISTRY` | `https://registry.npmmirror.com`（可由 `--build-arg NPM_REGISTRY` 覆盖） |
| `LANG` / `LC_ALL` | `C.UTF-8` |
| `CHROME_BIN` | `/usr/bin/chromium` |
| `EGO_LINUX_CHROME` | `/usr/bin/chromium` |
| `PUPPETEER_EXECUTABLE_PATH` | `/usr/bin/chromium` |

示例：启用 Basic Auth 并调整源端口：

```bash
docker run -d \
  --name dsh-admin \
  -p 3080:3080 \
  -v dsh-data:/root/.dsh \
  -v dsh-install:/usr/local/opt/dsh \
  -e DSH_PORT=3082 \
  -e PROXY_USERNAME=yourname \
  -e PROXY_PASSWORD=yourpass \
  --restart unless-stopped \
  registry.lanaqi.com/containers/dsh-admin:latest
```

Basic Auth 对 HTTP 与 WebSocket 均生效；未通过认证返回 `401` + `WWW-Authenticate`。静态资源 `/manifest.webmanifest`、`/favicon.svg`、`/favicon.ico` 不参与认证。

## 数据持久化

| 命名卷 | 容器内路径 | 内容 |
|---|---|---|
| `dsh-data` | `/root/.dsh` | DSH 自身配置与会话数据 |
| `dsh-install` | `/usr/local/opt/dsh` | DSH 安装文件（含预装的 `@next` 版本）与管理服务状态文件 `manager/state.json` |

首次挂载空卷时，Docker 会把镜像内 `/usr/local/opt/dsh` 的预装内容自动填充到卷中；之后在管理页升级/切换的版本与配置会保留在卷中，容器重建不丢失。彻底清理需先停容器再执行 `docker volume rm dsh-data dsh-install`。

## 说明

- `node-pty` 自带的 Linux 预编译产物链接 glibc，Alpine（musl）下不可用；镜像构建时和运行期安装 DSH 时均通过 `allow-scripts=node-pty` 与 `npm_config_build_from_source=true` 从源码编译。运行镜像保留 `python3`、`build-base`、`python3-dev`、`linux-headers` 供编译原生模块。
- 管理服务反向代理与 `proxy/` 模块（`upstream-token.js`、`compression.js`）配合完成 DSH 的认证跳转、内容改写与 WebSocket 转发。
- 浏览器测试使用系统 Chromium（`/usr/bin/chromium`）及 `chromedriver`，并已创建 `/usr/bin/google-chrome`、`/usr/bin/google-chrome-stable` 软链以兼容 `dsh-browser`、`dsh-browser-cdp` 等插件对系统 Chrome 的探测；需要显示器的 GUI 程序可用 `xvfb-run -a <命令>`；容器内以 root 运行 Chromium 时需加 `--no-sandbox`。
