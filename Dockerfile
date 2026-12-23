ARG NPM_REGISTRY=https://registry.npmmirror.com
ARG DSH_VERSION=0.3.0-rc.4
ARG DSH_PLUGINS="dsh-mobile-plugin dsh-better-sidebar billion-context ds-harness-remote @vfvrpq/dsh-file-explorer @xmanrui/dsh-im dsh-browser dsh-browser-cdp @michengai/dsh-archive-manager dsh-mnemon dsh-prompt-rewriter dsh-brief-sidebar dsh-remote dsh-context @michengai/dsh-skills-manager"
ARG APK_MIRROR=https://mirrors.huaweicloud.com/alpine
ARG PIP_INDEX_URL=https://repo.huaweicloud.com/repository/pypi/simple
ARG EXTRA_APK_PACKAGES=""

# ------------------------------------------------------------------
# 阶段 1：TS 类型检查 + Rstest 测试 + Rsbuild 前后端打包 + 后端冒烟测试
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS web-builder
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
# 让自定义镜像源的 tarball 主机替换为 NPM_REGISTRY 主机，确保从指定源拉取
ENV npm_config_replace_registry_host=always
RUN apk add --no-cache python3 make g++
WORKDIR /build

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.server.json tsconfig.web.json rsbuild.config.ts rstest.config.ts ./
COPY src ./src
COPY tests ./tests
COPY docs ./docs
COPY scripts/check-syntax.mjs ./scripts/check-syntax.mjs
RUN node -e "const pty=require('node-pty');const p=pty.spawn('/bin/sh',['-c','echo PTY_BUILD_OK'],{name:'xterm',cols:80,rows:24,cwd:'/tmp'});let s='';p.onData(d=>{s+=d;});p.onExit(e=>{setTimeout(()=>{console.log('pty exitCode='+e.exitCode+' output='+JSON.stringify(s));process.exit(e.exitCode===0&&s.includes('PTY_BUILD_OK')?0:1);},300);});setTimeout(()=>{console.error('pty self-check timeout');process.exit(1);},10000);" \
    && rm -rf node_modules/node-pty/build/Release/obj.target node_modules/node-pty/build/obj.target
RUN npm run typecheck && npm run test && npm run build && ls -la dist dist/server dist/public

COPY scripts/smoke-server.mjs ./scripts/smoke-server.mjs
RUN node ./scripts/smoke-server.mjs

# ------------------------------------------------------------------
# 阶段 2：安装预装 DSH 到独立目录、生成默认插件种子并与 store 共享硬链接
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS dsh-builder
ARG NPM_REGISTRY
ARG DSH_VERSION
ARG DSH_PLUGINS
ARG DSH_PLUGINS_REFRESH=1
ARG APK_MIRROR

RUN printf '%s\n%s\n' "${APK_MIRROR%/}/v3.25/main" "${APK_MIRROR%/}/v3.25/community" > /etc/apk/repositories \
    && apk add --no-cache python3 make g++

ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
ENV npm_config_build_from_source=true

RUN npm install -g --no-audit --no-fund pnpm@12.30.1 \
    && mkdir -p /out/app-tree/preset-dsh \
    && npm install -g --prefix /usr/local/opt/dsh/.preset-tmp --no-audit --no-fund --allow-scripts=node-pty,@deepseek-ai/dsh-subprocess-local,koffi,protobufjs @deepseek-ai/dsh@${DSH_VERSION}

COPY scripts/build-seed.mjs scripts/fix-musl-binaries.sh /build/

# 运行期 store 固定为 /app/pnpm-store（在 /app 下不会被挂载卷覆盖），构建时直接用最终路径写入 .modules.yaml
ENV PNPM_STORE_DIR=/app/pnpm-store

# 种子用 cp -al 硬链接拷贝到输出树，再把 store mv 进同一输出树，最终单条 COPY 保留硬链接避免双份占空间
# 对全新安装的 DSH 强制要求 koffi musl 对齐命中（>0），种子内如有 koffi 同样原子对齐
RUN KOFFI_REQUIRE_MATCH=1 sh /build/fix-musl-binaries.sh /usr/local/opt/dsh \
    && NPM_REGISTRY="${NPM_REGISTRY}" DSH_PLUGINS="${DSH_PLUGINS}" DSH_PLUGINS_REFRESH="${DSH_PLUGINS_REFRESH}" DSH_PRESET_PREFIX=/usr/local/opt/dsh/.preset-tmp OUT_DIR=/out/seed-stage DSH_INSTALL_DIR=/out/app-tree/preset-dsh PNPM_STORE_DIR=/app/pnpm-store node /build/build-seed.mjs \
    && mkdir -p /out/app-tree \
    && mkdir -p /app/pnpm-store \
    && cp -al /out/seed-stage/seed /out/app-tree/seed \
    && cp /out/seed-stage/version /out/app-tree/version \
    && mv /app/pnpm-store /out/app-tree/pnpm-store \
    && rm -rf /out/seed-stage \
    && sh /build/fix-musl-binaries.sh /out/app-tree/seed \
    && find /out/app-tree/seed -name '*.log' -type f -delete \
    && rm -rf /out/app-tree/seed/logs /out/app-tree/seed/cache

# ------------------------------------------------------------------
# 阶段 2.5：按根锁文件安装生产依赖并裁剪到后端运行时闭包，版本与 package-lock 完全一致
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25 AS prod-deps
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
ENV npm_config_replace_registry_host=always
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY scripts/prepare-runtime-deps.mjs ./scripts/prepare-runtime-deps.mjs
RUN node scripts/prepare-runtime-deps.mjs \
    && node --input-type=module -e "for (const m of ['hono', '@hono/node-server', 'http-proxy', 'ws', 'semver', 'yaml']) { await import(m); } console.log('RUNTIME_DEPS_OK')"

# ------------------------------------------------------------------
# 阶段 3：精简最终运行镜像（保留六大语言核心工具链 + Helm + 浏览器 + 中文）
# ------------------------------------------------------------------
FROM node:26.15-alpine3.25

ARG APK_MIRROR
ARG NPM_REGISTRY
ARG PIP_INDEX_URL
ARG EXTRA_APK_PACKAGES
ARG DSH_PLUGINS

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
    NODE_ENV=production PORT=3080 DSH_PORT=3079

ENV PATH="/usr/local/bin:/go/bin:${JAVA_HOME}/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin"

# 剔除体积大的非核心包与大文件（gradle、clang、gdb、buildx、思源全套字体、jmods、vim、chromedriver、mesa gallium/LLVM 驱动与 ICU 数据等），保留核心编译与运行能力
RUN printf '%s\n%s\n' "${APK_MIRROR%/}/v3.25/main" "${APK_MIRROR%/}/v3.25/community" > /etc/apk/repositories \
    && apk add --no-cache \
       docker-cli docker-cli-compose kubectl helm openssh-client-default \
       rust cargo rustfmt rust-clippy go openjdk25-jdk maven \
       python3 py3-pip py3-pytest python3-dev uv linux-headers build-base \
       cmake ninja pkgconf gettext patch git git-lfs \
       curl wget nano jq ripgrep fd less file procps-ng htop tmux tree \
       coreutils findutils grep sed gawk diffutils xz zstd unzip zip \
       ca-certificates openssl bash bash-completion tzdata iproute2 bind-tools iputils netcat-openbsd socat \
       xvfb xvfb-run xauth chromium mesa-gbm nss alsa-lib cups-libs libxkbcommon \
       fontconfig font-noto-emoji font-dejavu font-liberation font-wqy-zenhei \
       tini gcompat ${EXTRA_APK_PACKAGES} \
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

COPY scripts/chromium-wrapper.sh /usr/local/bin/chromium
RUN chmod +x /usr/local/bin/chromium

COPY scripts/fix-musl-binaries.sh /usr/local/bin/fix-musl-binaries.sh

# 一次性拷入同一输出树（preset-dsh、seed、pnpm-store、version），保留相互之间的硬链接
COPY --from=dsh-builder /out/app-tree/ /app/

# 运行依赖来自 prod-deps 锁一致安装并裁剪后的产物，node-pty 用 web-builder 预编译副本覆盖
WORKDIR /app
COPY --from=prod-deps /build/node_modules /app/node_modules
COPY --from=web-builder /build/node_modules/node-pty /app/node_modules/node-pty
RUN printf '{"name":"dsh-admin-runtime","private":true,"type":"module"}\n' > /app/package.json \
    && node -e "import('node-pty').then(m=>{const pty=m.default||m;const p=pty.spawn('/bin/sh',['-c','echo PROD_PTY_OK'],{name:'xterm'});let s='';p.onData(d=>{s+=d;});p.onExit(e=>{setTimeout(()=>{console.log('prod pty exitCode='+e.exitCode+' output='+JSON.stringify(s));process.exit(e.exitCode===0&&s.includes('PROD_PTY_OK')?0:1);},300);});setTimeout(()=>{console.error('prod pty self-check timeout');process.exit(1);},10000);})" \
    && rm -rf /root/.cache /root/.npm

# 工具链与 node-pty 探测放在最终依赖就绪之后执行，确保 PTY 自检真实生效
COPY scripts/verify-env.sh /tmp/verify-env.sh
RUN bash /tmp/verify-env.sh && rm -f /tmp/verify-env.sh && rm -rf /root/.cache /root/.npm

COPY --from=web-builder /build/dist/server/server.js /app/server.js
COPY --from=web-builder /build/dist/public /app/public
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# 构建期自检：种子启动验证（用 /app/preset-dsh 副本）与入口挂载覆盖自愈 + /root 持久化验证
COPY scripts/verify-dsh-boot.mjs /tmp/verify-dsh-boot.mjs
RUN DSH_BIN="/app/preset-dsh/$(cat /app/version)/lib/node_modules/@deepseek-ai/dsh/lib/bin.js" DSH_SEED_DIR=/app/seed VERIFY_PORT=39179 node /tmp/verify-dsh-boot.mjs \
    && rm -f /tmp/verify-dsh-boot.mjs && rm -rf /root/.cache /root/.npm

COPY scripts/verify-entrypoint.sh /tmp/verify-entrypoint.sh
RUN sh /tmp/verify-entrypoint.sh && rm -f /tmp/verify-entrypoint.sh

# 清理构建期自检产生的临时文件、缓存与测试配置残留（含历史遗留的 /etc/npmrc）
RUN rm -rf /tmp/* /tmp/.[!.]* /var/cache/* /root/.cache /root/.npm /root/.config /root/.local /root/.mnemon /root/.m2 /root/.gitconfig /etc/npmrc 2>/dev/null || true

VOLUME ["/data"]
EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3080}/__admin/healthz" >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "--max-old-space-size=192", "/app/server.js"]
