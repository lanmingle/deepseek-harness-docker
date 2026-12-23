# syntax=docker/dockerfile:1
# 构建参数：版本、包源与默认插件清单
ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG DSH_VERSION=0.3.0-rc.4
ARG DSH_PLUGINS="dsh-ops dsh-mobile-plugin dsh-better-sidebar billion-context ds-harness-remote @vfvrpq/dsh-file-explorer @xmanrui/dsh-im dsh-browser dsh-browser-cdp @michengai/dsh-archive-manager dsh-mnemon dsh-prompt-rewriter dsh-brief-sidebar dsh-remote dsh-context @michengai/dsh-skills-manager"
ARG DSH_PLUGINS_REFRESH=1
ARG APK_MIRROR=https://mirrors.huaweicloud.com/alpine
ARG PIP_INDEX_URL=https://repo.huaweicloud.com/repository/pypi/simple
ARG EXTRA_APK_PACKAGES=""

# ------------------------------------------------------------------
# 阶段 1：安装依赖、类型检查、Rstest 测试、Rsbuild 打包与管理服务冒烟
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS web-builder
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY} \
    npm_config_replace_registry_host=always
WORKDIR /build

# node-pty 在 musl 下需要源码编译工具链
RUN apk add --no-cache g++ make python3

# 先拷贝依赖清单，利用构建缓存避免源码变更时重复安装依赖
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# 源码、测试、文档与脚本在依赖安装后统一拷入，文档契约测试依赖 docs
COPY . .

# 单层完成 PTY 自检、类型与语法检查、测试、打包、产物核对与后端冒烟
RUN node -e "const pty=require('node-pty');const p=pty.spawn('/bin/sh',['-c','echo PTY_BUILD_OK'],{name:'xterm',cols:80,rows:24,cwd:'/tmp'});let s='';p.onData(d=>{s+=d;});p.onExit(e=>{setTimeout(()=>{console.log('pty exitCode='+e.exitCode+' output='+JSON.stringify(s));process.exit(e.exitCode===0&&s.includes('PTY_BUILD_OK')?0:1);},300);});setTimeout(()=>{console.error('pty self-check timeout');process.exit(1);},10000);" \
    && rm -rf node_modules/node-pty/build/Release/obj.target node_modules/node-pty/build/obj.target \
    && npm run typecheck \
    && npm run test \
    && npm run build \
    && ls -la dist dist/server dist/public \
    && node ./scripts/smoke-server.mjs

# ------------------------------------------------------------------
# 阶段 2：安装预装 DSH，生成默认插件与内置组件种子并共享 pnpm store 硬链接
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS dsh-builder
ARG NPM_REGISTRY
ARG DSH_VERSION
ARG DSH_PLUGINS
ARG DSH_PLUGINS_REFRESH=1
ARG APK_MIRROR

ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY} \
    npm_config_build_from_source=true \
    PNPM_STORE_DIR=/app/pnpm-store

# 切换 Alpine 镜像源并准备原生模块编译工具
RUN printf '%s\n%s\n' "${APK_MIRROR%/}/v3.25/main" "${APK_MIRROR%/}/v3.25/community" > /etc/apk/repositories \
    && apk add --no-cache g++ make python3

# 安装 pnpm 与预装 DSH；DSH_VERSION 变化时本层缓存自动失效
RUN --mount=type=cache,target=/root/.npm \
    npm install -g --no-audit --no-fund pnpm@12.30.1 \
    && mkdir -p /out/app-tree/preset-dsh /usr/local/opt/dsh/.preset-tmp /app/pnpm-store \
    && npm install -g --prefix /usr/local/opt/dsh/.preset-tmp --no-audit --no-fund \
       --allow-scripts=node-pty,@deepseek-ai/dsh-subprocess-local,koffi,protobufjs \
       "@deepseek-ai/dsh@${DSH_VERSION}"

# 单层完成 koffi musl 对齐、种子生成与硬链接组装；DSH_PLUGINS_REFRESH 用于主动打破缓存
RUN --mount=type=bind,source=scripts,target=/build-scripts \
    KOFFI_REQUIRE_MATCH=1 sh /build-scripts/fix-musl-binaries.sh /usr/local/opt/dsh \
    && NPM_REGISTRY="${NPM_REGISTRY}" DSH_PLUGINS="${DSH_PLUGINS}" DSH_PLUGINS_REFRESH="${DSH_PLUGINS_REFRESH}" \
       DSH_PRESET_PREFIX=/usr/local/opt/dsh/.preset-tmp OUT_DIR=/out/seed-stage \
       DSH_INSTALL_DIR=/out/app-tree/preset-dsh PNPM_STORE_DIR=/app/pnpm-store \
       node /build-scripts/build-seed.mjs \
    && cp -al /out/seed-stage/seed /out/app-tree/seed \
    && cp /out/seed-stage/version /out/app-tree/version \
    && mv /app/pnpm-store /out/app-tree/pnpm-store \
    && rm -rf /out/seed-stage \
    && sh /build-scripts/fix-musl-binaries.sh /out/app-tree/seed \
    && find /out/app-tree/seed -name '*.log' -type f -delete \
    && rm -rf /out/app-tree/seed/logs /out/app-tree/seed/cache

# ------------------------------------------------------------------
# 阶段 3：按根锁文件安装生产依赖并裁剪到后端运行时闭包
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS prod-deps
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY} \
    npm_config_replace_registry_host=always
WORKDIR /build

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# 计算运行时依赖闭包并验证裁剪后的 ESM 导入完整可用
RUN --mount=type=bind,source=scripts/prepare-runtime-deps.mjs,target=/prepare-runtime-deps.mjs \
    node /prepare-runtime-deps.mjs \
    && node --input-type=module -e "for (const m of ['hono', '@hono/node-server', 'http-proxy', 'ws', 'semver', 'yaml']) { await import(m); } console.log('RUNTIME_DEPS_OK')"

# ------------------------------------------------------------------
# 阶段 4：最终运行镜像（六大语言核心工具链、Helm、Chromium、中文字体）
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25

ARG APK_MIRROR
ARG NPM_REGISTRY
ARG PIP_INDEX_URL
ARG EXTRA_APK_PACKAGES
ARG DSH_PLUGINS
ARG DSH_VERSION

LABEL org.opencontainers.image.title="dsh-admin" \
      org.opencontainers.image.description="DeepSeek Harness Web 管理服务" \
      org.opencontainers.image.version="${DSH_VERSION}"

ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    TZ=Asia/Shanghai \
    PYTHONUTF8=1 PYTHONIOENCODING=utf-8 PIP_BREAK_SYSTEM_PACKAGES=1 \
    PIP_INDEX_URL=${PIP_INDEX_URL} UV_INDEX_URL=${PIP_INDEX_URL} \
    NPM_CONFIG_REGISTRY=${NPM_REGISTRY} DEFAULT_DSH_PLUGINS=${DSH_PLUGINS} \
    PNPM_STORE_DIR=/app/pnpm-store \
    JAVA_HOME=/usr/lib/jvm/default-jvm GOPATH=/go \
    CHROME_BIN=/usr/local/bin/chromium CHROMIUM_PATH=/usr/local/bin/chromium CHROMIUM_BIN=/usr/local/bin/chromium \
    EGO_LINUX_CHROME=/usr/local/bin/chromium PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/chromium \
    PUPPETEER_SKIP_BROWSER_DOWNLOAD=true PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production PORT=3080 DSH_PORT=3079 DSH_AUTO_START=false

ENV PATH="/usr/local/bin:/go/bin:${JAVA_HOME}/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin"

# 安装运行时工具链并同层清理非核心大文件（jmods、静态库、文档、ICU 数据与 GPU 驱动）
RUN --mount=type=cache,target=/root/.npm \
    printf '%s\n%s\n' "${APK_MIRROR%/}/v3.25/main" "${APK_MIRROR%/}/v3.25/community" > /etc/apk/repositories \
    && apk add --no-cache \
       alsa-lib \
       bash \
       bash-completion \
       bind-tools \
       build-base \
       ca-certificates \
       cargo \
       chromium \
       cmake \
       coreutils \
       cups-libs \
       curl \
       diffutils \
       docker-cli \
       docker-cli-compose \
       fd \
       file \
       findutils \
       font-dejavu \
       font-liberation \
       font-noto-emoji \
       font-wqy-zenhei \
       fontconfig \
       gawk \
       gcompat \
       gettext \
       git \
       git-lfs \
       go \
       grep \
       helm \
       htop \
       iproute2 \
       iputils \
       jq \
       kubectl \
       less \
       libxkbcommon \
       linux-headers \
       make \
       maven \
       mesa-gbm \
       nano \
       netcat-openbsd \
       ninja \
       nss \
       openjdk25-jdk \
       openssh-client-default \
       openssl \
       patch \
       pkgconf \
       procps-ng \
       py3-pip \
       py3-pytest \
       python3 \
       python3-dev \
       ripgrep \
       rust \
       rust-clippy \
       rustfmt \
       sed \
       socat \
       tini \
       tmux \
       tree \
       tzdata \
       unzip \
       uv \
       wget \
       xauth \
       xvfb \
       xvfb-run \
       xz \
       zip \
       zstd \
       ${EXTRA_APK_PACKAGES} \
    && ln -sfn "$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")" /usr/lib/jvm/default-jvm \
    && rm -rf "$(readlink -f /usr/lib/jvm/default-jvm)/jmods" \
       /usr/lib/python3.14/config-*/libpython3.14.a \
       /usr/bin/lto-dump /usr/share/doc /usr/share/man /usr/share/info \
       /usr/share/icu /usr/lib/dri /usr/lib/libgallium-*.so \
    && git config --system --add safe.directory '*' \
    && git config --system core.quotepath false \
    && fc-cache -f \
    && npm install -g --no-audit --no-fund --registry="${NPM_REGISTRY}" pnpm@12.30.1 \
    && mkdir -p /data /work /go /usr/local/opt/dsh

# 安装入口脚本、koffi 对齐脚本与 Chromium 包装脚本，不保留构建上下文副本
RUN --mount=type=bind,source=scripts,target=/build-scripts \
    install -m 0755 /build-scripts/chromium-wrapper.sh /usr/local/bin/chromium \
    && install -m 0755 /build-scripts/fix-musl-binaries.sh /usr/local/bin/fix-musl-binaries.sh \
    && install -m 0755 /build-scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# 一次性拷入同一输出树（preset-dsh、seed、pnpm-store、version）保留相互硬链接
COPY --from=dsh-builder /out/app-tree/ /app/

WORKDIR /app
# 运行依赖来自 prod-deps 锁一致安装并裁剪后的产物，node-pty 用 web-builder 预编译副本覆盖
COPY --from=prod-deps /build/node_modules /app/node_modules
COPY --from=web-builder /build/node_modules/node-pty /app/node_modules/node-pty

# 单层完成生产 PTY 自检、工具链自检、DSH 启动自检、入口自检与缓存清理
RUN --mount=type=bind,source=scripts,target=/build-scripts \
    set -eu; \
    printf '{"name":"dsh-admin-runtime","private":true,"type":"module"}\n' > /app/package.json; \
    node -e "import('node-pty').then(m=>{const pty=m.default||m;const p=pty.spawn('/bin/sh',['-c','echo PROD_PTY_OK'],{name:'xterm'});let s='';p.onData(d=>{s+=d;});p.onExit(e=>{setTimeout(()=>{console.log('prod pty exitCode='+e.exitCode+' output='+JSON.stringify(s));process.exit(e.exitCode===0&&s.includes('PROD_PTY_OK')?0:1);},300);});setTimeout(()=>{console.error('prod pty self-check timeout');process.exit(1);},10000);})"; \
    bash /build-scripts/verify-env.sh; \
    DSH_BIN="/app/preset-dsh/$(cat /app/version)/lib/node_modules/@deepseek-ai/dsh/lib/bin.js" \
      DSH_SEED_DIR=/app/seed VERIFY_PORT=39179 node /build-scripts/verify-dsh-boot.mjs; \
    sh /build-scripts/verify-entrypoint.sh; \
    rm -rf /root/.cache /root/.npm /root/.config /root/.local /root/.mnemon /root/.m2 /root/.gitconfig /etc/npmrc /var/cache/*

# 管理服务打包产物与前端静态资源在自检后拷入，避免产物变更触发重复自检
COPY --from=web-builder /build/dist/server/server.js /app/server.js
COPY --from=web-builder /build/dist/public /app/public

VOLUME ["/data"]
EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3080}/__admin/healthz" >/dev/null 2>&1 || exit 1

STOPSIGNAL SIGTERM
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--max-old-space-size=192", "/app/server.js"]
