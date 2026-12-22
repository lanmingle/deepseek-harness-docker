FROM node:26.15-alpine3.25 AS dsh-base

ARG NPM_REGISTRY=https://registry.npmmirror.com

ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}

COPY ./repositories /etc/apk/repositories

# -----------------------------------------------------

FROM dsh-base AS dsh-builder

RUN apk add --no-cache \
    python3 make g++ \
    && mkdir -p /usr/local/opt/dsh/ \
    && printf 'allow-scripts=node-pty\n' > /root/.npmrc \
    && npm_config_build_from_source=true \
    && npm install -g \
    --prefix /usr/local/opt/dsh/ \
    --no-audit --no-fund \
    @deepseek-ai/dsh@next

# -----------------------------------------------------

FROM dsh-base

ENV LANG=C.UTF-8 LC_ALL=C.UTF-8
ENV CHROME_BIN=/usr/bin/chromium
ENV EGO_LINUX_CHROME=/usr/bin/chromium
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apk add --no-cache \
      docker-cli docker-cli-compose docker-cli-buildx \
      kubectl kubectl-bash-completion openssh-client-default \
      rust cargo go openjdk25-jdk maven gradle \
      python3 py3-pip py3-pytest python3-dev linux-headers build-base \
      clang23 lld23 cmake samurai pkgconf autoconf automake libtool bison flex \
      gettext patch gdb strace lsof git git-lfs glab github-cli \
      curl wget nano jq vim neovim shellcheck ruff yq-go ripgrep fd \
      fzf bat httpie aria2 ffmpeg procps-ng htop tmux tree less file \
      coreutils findutils grep sed gawk diffutils rsync xz bzip2 zstd 7zip \
      unzip zip ca-certificates openssl bash bash-completion tzdata iproute2 \
      bind-tools iputils netcat-openbsd socat tcpdump iperf3 nmap xvfb xauth \
      xvfb-run chromium chromium-chromedriver mesa-gbm mesa-dri-gallium mesa-egl mesa-gl \
      mesa-gles nss alsa-lib cups-libs libxkbcommon xkeyboard-config \
      fontconfig font-noto-cjk font-noto-emoji font-dejavu font-liberation font-wqy-zenhei \
      && npm install -g --no-audit --no-fund pnpm \
      && curl -LsSf https://astral.sh/uv/install.sh | UV_INSTALL_DIR=/usr/local/bin sh

COPY --from=dsh-builder /usr/local/opt/dsh/ /usr/local/opt/dsh/

COPY ./proxy/ /app/proxy/

COPY ./manager/ /app/manager/

RUN cd /app/proxy \
    && npm install --omit=dev --no-audit --no-fund \
    && cd /app/manager \
    && npm install --omit=dev --no-audit --no-fund

EXPOSE 3080

CMD ["node", "/app/manager/index.js"]
