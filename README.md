# DSH 管理版镜像说明

本镜像将 `@deepseek-ai/dsh` 的 `dsh web` 工作台打包为可通过浏览器直接使用的容器服务，内置 Hono 管理后端与 React 19 中文管理前端，提供登录框鉴权、多版本程序管理、多环境数据管理、插件管理、双栏文件管理、CLI 终端与本地工具配置管理，并内置六大语言核心工具链、Chromium 浏览器、中文字体、kubectl 与 Helm。镜像构建标签与预装 DSH 版本保持一致。

## 项目简介

管理服务对外只暴露一个端口 `3080`，内部通过回环地址 `127.0.0.1:3079` 与唯一的 DSH 子进程通信。登录成功后会话保存在 `HttpOnly` Cookie 中，访问工作台时自动完成 `launch token` 换会话，并为非本机访问注入兼容脚本与 `loopback` 替换。

- 后端技术：Hono、`@hono/node-server`、`http-proxy`、`node-pty`、`ws`、`semver`、`yaml`，使用 TypeScript 编写。
- 前端技术：React 19、react-router、zustand、Tailwind CSS 4、tailwind-variants、`@xterm/xterm`，使用 Rsbuild 打包，界面固定中文。
- 精简与持久化：镜像已剔除大体积非核心包；预装程序与插件包缓存放在不被挂载遮盖的 `/app` 下；`root` 目录运行数据统一链接到 `/data/home` 持久保存。

## 快速部署

镜像标签规则：镜像标签必须与预装 DSH 版本一致，例如预装版本为 `0.3.0-rc.4` 时，镜像标签使用 `0.3.0-rc.4`（下文示例镜像名为 `registry.lanaqi.com/containers/dsh-admin:0.3.0-rc.4`，本地构建可简写为 `dsh-admin:0.3.0-rc.4`）。

### 构建镜像

在项目根目录执行 `docker build`，所有阶段基础镜像固定为 `node:26.15-alpine3.25`，镜像标签与 `DSH_VERSION` 保持一致。

```bash
docker build \
  --build-arg DSH_VERSION=0.3.0-rc.4 \
  -t registry.lanaqi.com/containers/dsh-admin:0.3.0-rc.4 .
```

### 容器运行

使用 `docker run` 启动单实例容器，同时挂载数据卷 `/data` 与程序卷 `/usr/local/opt/dsh`。

```bash
docker run -d \
  --name dsh-admin \
  --shm-size=1g \
  --restart unless-stopped \
  -p 3080:3080 \
  -e ADMIN_PASSWORD="ChangeMe-2026" \
  -v dsh-data:/data \
  -v dsh-versions:/usr/local/opt/dsh \
  registry.lanaqi.com/containers/dsh-admin:0.3.0-rc.4
```

登录与进入工作台步骤：

1. 未设置 `ADMIN_PASSWORD` 时执行 `docker logs dsh-admin` 读取首次生成的随机密码（明文只打印一次）；设置了 `ADMIN_PASSWORD` 时直接使用该密码。
2. 浏览器访问 `http://<宿主机地址>:3080/__admin/`，在中文登录页输入密码进入后台。
3. 点击顶栏「打开 DSH」或直接访问根路径 `/`，管理服务自动换取 DSH 会话并进入工作台。

### 编排运行

仓库根目录自带 `docker-compose.yml`，镜像标签通过 `${DSH_VERSION:-0.3.0-rc.4}` 自动与构建参数 `DSH_VERSION` 保持一致。

```bash
docker compose up -d --build
docker compose logs -f dsh-admin
docker compose down
```

更多可直接保存运行的 `docker-compose.yml` 完整文件与多场景命令见 [部署指南](docs/部署指南.md)。

## 菜单说明

左侧菜单统一为四字中文并左对齐，「系统设置」子菜单默认收起，点击父菜单手动展开；界面只提供中文，不设英文切换。

- 运行概览：运行状态、快捷启停、内存占用分解（区分管理后端、DSH 主进程与插件子进程）、最近任务与工具链版本。
- 版本管理：程序库查询、远端版本查询、在线安装、删除与清理未引用版本。
- 环境管理：新建、克隆、切换、升级与降级、重命名、数据重置与删除环境。
- 存储管理：磁盘与目录占用明细、备份恢复与删除。
- 文件管理：左侧懒加载目录树，右侧上方文件列表，右侧下方多标签内嵌编辑器；支持新建、重命名、移动、上传、下载、删除保护及在指定目录打开终端。
- 终端命令：多标签交互式 Bash 终端，支持断线重连缓冲回放与 5 分钟空闲回收。
- 工具配置：Maven、npm、SSH、Git、pip、Docker 配置编辑与历史恢复，SSH 密钥管理，自定义配置文件 CRUD。
- 插件管理：插件安装、卸载、启停、升降级、批量操作、跨环境同步、构建审批、版本豁免与安全模式。
- 运行日志：实时日志、关键字筛选、暂停滚动与下载。
- 系统设置：默认收起的子菜单组，包含「常规设置」（npm 源与公开前缀）、「数据清理」（集中清理动作）、「账号安全」（改密与退出）三个四字子菜单。

## 目录端口

容器内业务目录不使用 `/opt`，核心目录分工与挂载方式如下，详细映射见 [目录结构](docs/目录结构.md)。

| 容器路径 | 保存内容 | 挂载方式 |
|---|---|---|
| `/app` | 管理程序、静态资源、镜像预装 DSH 副本 `preset-dsh`、默认种子 `seed`、包缓存 `pnpm-store` | 不挂载，镜像自带 |
| `/data` | 全局配置、各环境数据、备份、工具配置历史、`home` 持久化目录与日志 | 挂载命名卷 |
| `/work` | DSH 默认工作目录与用户项目代码 | 按需挂载目录 |
| `/usr/local/opt/dsh` | 运行期使用的各版本 DSH 程序目录 | 可挂载卷，缺失预装版本会自动恢复 |

- 挂载覆盖保护：即使外部挂载了空卷或宿主目录覆盖 `/usr/local/opt/dsh`，容器入口也会自动从 `/app/preset-dsh` 恢复预装版本。
- `root` 数据持久化：容器启动时把 `/root/.m2`、`/root/.ssh`、`/root/.mnemon` 等运行时写入项链接到 `/data/home` 下，重建容器挂载同一 `/data` 卷后配置与插件数据不丢失。
- 统一数据目录：`/data` 下按用途分为 `envs`、`backups/envs`、`backups/tool-configs`、`logs`、`cache`、`home` 子目录，旧版扁平布局启动时自动迁移。
- 端口分工：对外 `3080` 由管理服务监听；内部 `3079` 仅供 DSH 子进程在 `127.0.0.1` 监听，不对外映射。

## 环境参数

常用运行环境变量通过 `docker run -e` 或 compose 的 `environment` 传入，完整参考与示例见 [部署指南](docs/部署指南.md)。

| 参数名称 | 默认取值 | 作用说明 |
|---|---|---|
| `ADMIN_PASSWORD` | 无 | 设置后密码由环境变量托管并禁用页面改密；未设置时生成随机密码 |
| `PORT` | `3080` | 管理服务监听端口 |
| `DSH_PORT` | `3079` | DSH 内部回环监听端口 |
| `DSH_AUTO_START` | `true` | 设为 `false` 时不自动拉起 DSH |
| `DSH_MAX_OLD_SPACE_MB` | `1024` | DSH 主进程 V8 堆内存上限（MB） |
| `TZ` | `Asia/Shanghai` | 容器时区 |
| `PNPM_STORE_DIR` | `/app/pnpm-store` | pnpm 包存储目录，默认位于不挂载的 `/app` 内 |

## 构建参数

通过 `docker build --build-arg` 覆盖构建参数；修改 `DSH_VERSION` 时须同步把镜像 tag 设为同一版本号。自定义版本后构建期自检会实测启动与页面脚本匹配，失败会中止构建。

| 参数名称 | 默认取值 | 作用说明 |
|---|---|---|
| `DSH_VERSION` | `0.3.0-rc.4` | 预装 DSH 版本号或 tag，同时作为镜像标签 |
| `DSH_PLUGINS` | 15 个插件包名 | 预装插件列表，空格分隔包名或 `包名@版本`（默认仅写包名，构建时解析最新版并写入种子），传空字符串则不预装第三方插件 |
| `DSH_PLUGINS_REFRESH` | `1` | 修改取值可强制打破种子层缓存并重新解析最新插件版本（例如传时间戳） |
| `NPM_REGISTRY` | `https://registry.npmmirror.com` | 构建与运行默认 npm 源 |
| `APK_MIRROR` | `https://mirrors.huaweicloud.com/alpine` | Alpine apk 镜像站地址 |
| `PIP_INDEX_URL` | `https://repo.huaweicloud.com/repository/pypi/simple` | pip 与 uv 默认包源 |
| `EXTRA_APK_PACKAGES` | 无 | 额外追加安装的 apk 包名列表 |

默认预装的 15 个插件包名（不含 `dshmarket`；默认不写死版本号，构建时解析最新版并以精确版本写入种子 `package.json`）：

- `dsh-mobile-plugin`、`dsh-better-sidebar`、`billion-context`、`ds-harness-remote`
- `@vfvrpq/dsh-file-explorer`、`@xmanrui/dsh-im`、`dsh-browser`、`dsh-browser-cdp`
- `@michengai/dsh-archive-manager`、`dsh-mnemon`、`dsh-prompt-rewriter`、`dsh-brief-sidebar`
- `dsh-remote`、`dsh-context`、`@michengai/dsh-skills-manager`

## 反代配置

生产环境通过 Nginx 或 Caddy 终结 HTTPS 后转发到容器 `3080` 端口，必须透传 WebSocket 升级头并关闭转发缓冲。完整反代配置全文见 [部署指南](docs/部署指南.md)。

- 使用子域名根路径反代，或先在「常规设置」中登记公开路径前缀。
- 不对外暴露容器 `3079` 端口，不使用 `--network host`。

## 文档导航

项目全部设计、部署、使用与开发文档索引如下：

- [架构设计](docs/架构设计.md)：整体分层、请求转发链路、严格单实例模型与资源控制。
- [部署指南](docs/部署指南.md)：`docker run` 场景全集、完整 `docker-compose.yml` 示例、HTTPS 反代与升级例子。
- [目录结构](docs/目录结构.md)：容器目录、`/data` 与 `/root` 持久化映射、镜像布局与仓库结构。
- [模块设计](docs/模块设计.md)：后端模块职责、前端组件与状态设计、终端桥接与任务模型。
- [接口说明](docs/接口说明.md)：REST API 清单与完整 `curl` 示例、WebSocket 终端帧交互示例与 SSE。
- [数据机制](docs/数据机制.md)：配置存储、环境隔离、版本切换锁、插件兼容策略、挂载自愈与备份恢复。
- [构建测试](docs/构建测试.md)：多阶段流水线、镜像瘦身清单、构建参数、测试分层与通用构建命令。
- [功能指南](docs/功能指南.md)：各菜单操作步骤与全部工具配置文件的完整示例内容。
- [运维手册](docs/运维手册.md)：日常巡检、内存分析与优化、常见故障排查命令与完整备份恢复脚本。
- [AGENTS.md](AGENTS.md)：编码智能体与开发者的仓库开发规范、约束与检查命令。
