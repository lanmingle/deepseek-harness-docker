# DSH（DeepSeek Harness）需要 Node.js；官方 npm 包为 @deepseek-ai/dsh
#
# 本仓库只保留 admin 变体构建支持，基础镜像统一为 node:26.15-alpine3.25（Alpine 3.25 / musl）：
#   - 构建阶段安装最新 DSH（@next）到 /usr/local/opt/dsh/，并编译原生模块 node-pty；
#   - 运行阶段预装 DSH 到 /usr/local/opt/dsh/（首次挂载空卷时 Docker 自动填充，开箱即用），
#     通过 CMD 启动管理服务（页面安装/切换 DSH 版本、配置 npm 源、托管进程并反向代理）。
#
# 关键点：@deepseek-ai/dsh 依赖原生模块 node-pty（终端）。npm 包里自带的 Linux 预编译
# 产物链接 glibc，Alpine(musl) 不可用，且 npm 11 默认跳过依赖安装脚本；因此构建阶段需
# 放行 node-pty 安装脚本并强制从源码编译（node-gyp，需要 python3 + make + g++），再把
# /usr/local/opt/dsh/ 复制进运行镜像；运行镜像按 admin 依赖清单保留 python3/build-base/linux-headers，
# 供管理台切换 DSH 版本时在容器内继续从源码编译原生模块。

# ── 阶段 1：安装 DSH 并编译原生模块 ────────────────────────────────
FROM node:26.15-alpine3.25 AS dsh-builder

# npm 源（可通过 --build-arg NPM_REGISTRY 覆盖）
ARG NPM_REGISTRY=https://registry.npmmirror.com

ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}

# 覆盖 Alpine 源配置（仓库内置华为云镜像）
COPY ./repositories /etc/apk/repositories

# npm 11 默认跳过依赖安装脚本：仅放行 node-pty，并强制在 Alpine(musl) 下从源码编译
# （node-pty 自带的 Linux 预编译产物链接 glibc，musl 环境不可用）
RUN printf 'allow-scripts=node-pty\n' > /root/.npmrc \
    && apk add --no-cache python3 make g++ \
    && npm_config_build_from_source=true npm install -g --prefix /usr/local/opt/dsh/ --no-audit --no-fund @deepseek-ai/dsh@next \
    && mkdir -p /usr/local/opt/dsh/

# ── 阶段 2：运行镜像（仅 admin 变体）───────────────────────────────
FROM node:26.15-alpine3.25

# npm 源（构建期与运行期均使用；运行期管理服务的 npm 源默认值也读取该变量）
ARG NPM_REGISTRY=https://registry.npmmirror.com

ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}

# 运行期统一 UTF-8 环境（中文/字体与 GUI 支持）
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8

# 浏览器可执行文件路径环境变量
ENV CHROME_BIN=/usr/bin/chromium
ENV EGO_LINUX_CHROME=/usr/bin/chromium
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app

# 仅支持 admin 变体；可用 --build-arg DEV_TOOLS=admin 指定
ARG DEV_TOOLS=admin

# 覆盖 Alpine 源配置（仓库内置华为云镜像），供下面安装 admin 依赖
COPY ./repositories /etc/apk/repositories

# admin 依赖（由 .build-variants 按前缀读取，均为 Alpine 包名）：
#   第二列 → apk add；第三列 → npm install -g（如 pnpm）；第四列 = 1 → 安装 uv
COPY .build-variants /app/.build-variants

RUN PACKAGES="$(awk -F'|' -v p="$DEV_TOOLS" '$1==p {print $2}' /app/.build-variants)"; \
    NPM_PKGS="$(awk -F'|' -v p="$DEV_TOOLS" '$1==p {print $3}' /app/.build-variants)"; \
    UV_FLAG="$(awk -F'|' -v p="$DEV_TOOLS" '$1==p {print $4}' /app/.build-variants)"; \
    if [ -z "$PACKAGES" ]; then \
      echo "错误：不支持的 DEV_TOOLS=$DEV_TOOLS（本仓库仅保留 admin 变体）" >&2; \
      exit 1; \
    fi; \
    apk add --no-cache $PACKAGES; \
    if [ -n "$NPM_PKGS" ]; then \
      npm install -g --no-audit --no-fund $NPM_PKGS; \
    fi; \
    if [ "$UV_FLAG" = "1" ]; then \
      curl -LsSf https://astral.sh/uv/install.sh | UV_INSTALL_DIR=/usr/local/bin sh; \
    fi

# 将 Chromium 暴露为系统 Chrome 路径，兼容 dsh-browser 等插件对 google-chrome 的探测
RUN ln -sf /usr/bin/chromium /usr/bin/google-chrome \
    && ln -sf /usr/bin/chromium /usr/bin/google-chrome-stable

# 预装的最新 DSH 复制到管理服务安装目录 /usr/local/opt/dsh/
COPY --from=dsh-builder /usr/local/opt/dsh/ /usr/local/opt/dsh/

# 将预装 DSH 的实际版本写入 /tmp/app_version.env
RUN node -p "'APP_VERSION=' + require('/usr/local/opt/dsh/lib/node_modules/@deepseek-ai/dsh/package.json').version" > /tmp/app_version.env

# 代理代码及其依赖（http-proxy）
COPY proxy/ /app/proxy/

RUN cd /app/proxy && npm install --omit=dev --no-audit --no-fund

# 管理服务：页面安装/切换 DSH 版本、配置 npm 源、托管 DSH 进程并反向代理
COPY manager/ /app/manager/

RUN cd /app/manager && npm install --omit=dev --no-audit --no-fund

# CMD 启动管理服务（本仓库仅支持 admin 变体）
CMD ["node", "/app/manager/index.js"]

# 对外端口：管理服务默认监听 3080（DSH 在容器内监听 127.0.0.1:<DSH_PORT>，不直接暴露）
EXPOSE 3080
