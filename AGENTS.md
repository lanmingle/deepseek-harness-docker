# 仓库开发指南

本件规定参与本仓库开发的编码智能体与开发者必须遵守的架构约束、目录规划、构建测试方式、代码规范、资源与镜像优化原则以及交付验收标准。修改代码、脚本、配置或文档前必须阅读本件。

## 项目定位

本仓库把 `@deepseek-ai/dsh` 的 `dsh web` 打包为 Docker 镜像，使用 Hono 5 管理后端与 React 19 中文管理前端接管登录、多版本程序、多环境数据、插件、双栏文件管理、Web 终端与工具配置管理，并把 DSH Web 完整对外转发（非本机浏览器访问也可用）。

- 实现尺度：管理功能完整但代码直接清晰，不做过度抽象与过度防御（不加限流封禁、Origin 强校验、强制自定义头或额外改写 CSP）。
- 界面约定：界面固定中文，不提供英文切换；左侧菜单项统一四个汉字并左对齐；「系统设置」子菜单默认收起，点击父项手动展开。
- 默认行为：容器启动后默认不拉起 DSH，仅显式设置 `DSH_AUTO_START=true` 时自动启动；登录后可在「运行概览」手动启动或停止。

## 硬性约束

以下约束为仓库固定设计规则，优先级最高，不得擅自推翻：

- 基础镜像：Dockerfile 所有构建阶段统一使用 `node:26.15-alpine3.25`，不得换成 glibc 基础镜像。
- 后端框架：必须使用 Hono 5 与 `@hono/node-server` 配 TypeScript；DSH 转发增强（`polyfill` 注入、`loopback` 替换、`launch token` 自动换 Cookie、WebSocket 转发）必须完整保留。
- 密码策略：使用登录框页面鉴权，废弃 Basic Auth。设置 `ADMIN_PASSWORD` 时密码由环境变量托管并禁用页面改密；未设置时首次生成随机密码在 `docker logs` 明文打印一次，scrypt 哈希写入 `/data/config.json` 并支持页面改密。
- 目录边界：容器内业务不使用 `/opt`。程序与镜像自带种子、预装副本、包缓存放 `/app`（不挂卷）；持久化数据放 `/data`（核心卷）；工作区放 `/work`；运行期 DSH 程序目录为 `/usr/local/opt/dsh/<版本>`。
- 标签一致：构建出的 Docker 镜像 tag 必须与预装 `DSH_VERSION` 完全一致（例如 `DSH_VERSION=0.3.0-rc.4` 对应镜像标签 `0.3.0-rc.4`）；文档、compose 与命令示例必须同步保持该规则。
- 单实例运行：同一时间只允许运行一个 DSH 子进程；切换环境或版本必须先彻底停止旧进程再启动新进程；内部固定回环 `3079`，对外容器端口 `3080`。
- 自动启停：`DSH_AUTO_START` 默认值为假，只有显式传入 `true` 才在管理服务监听后自动启动当前激活环境；Dockerfile 与文档示例的默认值必须与代码保持一致。
- 默认插件：第三方预装清单以 Dockerfile `ARG DSH_PLUGINS` 为准（当前 16 个插件包名，不写死版本号，保留 `--build-arg` 覆盖入口）；官方内置可选组件由 `scripts/build-seed.mjs` 读取 DSH 自带 `OPTIONAL_BUNDLES` 后默认启用常用项，以下 6 个保持停用：`@deepseek-ai/dsh-read-aloud-bundle`、`@deepseek-ai/dsh-experimental-plugin-market-bundle`、`@deepseek-ai/dsh-experimental-forge-bundle`、`@deepseek-ai/dsh-experimental-inspector-profile`、`@deepseek-ai/dsh-subagent-codex`、`@deepseek-ai/dsh-subagent-claude-code`。
- Git 约束：未经明确授权不得执行提交、推送、重置、强制切分支等改写仓库或历史的命令。

## 目录规划

仓库顶层结构与职责如下，新增文件必须放入对应分层目录，文件命名遵守既有约定。

| 仓库路径 | 保存内容 | 命名与结构说明 |
|---|---|---|
| `src/server` | Hono 后端、编排、版本、插件、文件、终端、指标等模块 | 小驼峰 `.ts` 文件，平铺模块 |
| `src/web` | React 19 中文前端 | 入口 `main.tsx`、路由 `router.tsx` |
| `src/web/features` | 按功能域划分的页面与子组件 | kebab-case 目录，组件文件 PascalCase 且与组件名一致 |
| `src/web/shared` | UI 基础组件、布局、API 封装、字典、类型与工具 | 跨功能复用代码只放此处 |
| `src/web/stores` | zustand 状态存储 | 按职责拆小 store |
| `scripts` | 构建与入口 Shell / Node 脚本 | Shell 统一 POSIX sh 或 bash 且通过 `bash -n` / `sh -n` 语法检查 |
| `tests` | Rstest 单元与组件测试 | 根目录后端测试，`web/` 子目录前端测试 |
| `docs` | 专题文档（全四字中文文件名） | 修改功能行为时同步更新对应文档 |

## 构建测试

TypeScript 编译、测试与打包全部在 Dockerfile 的 `docker build` 阶段内执行。使用 WSL 构建时只向约定构建目录（本项目为 `/opt/tmp`）同步源码并执行 `docker build` 与 `docker run`，不在 WSL 宿主安装包或运行宿主 Node/npm 编译代码；文档与命令示例中不写任何个人机器的用户目录路径。

- 同步代码时排除 `.git`、`node_modules`、`dist`、`*.log`、`.env`、`.env.*`。
- 阶段一快速验证命令示例（只验证类型、测试、打包与管理服务冒烟）：

```bash
docker build --progress=plain --target web-builder -t dsh-web-builder:check .
```

- 镜像标签与版本一致构建命令示例（在 WSL 构建目录内执行）：

```bash
DSH_VERSION=0.3.0-rc.4
docker build --progress=plain \
  --build-arg DSH_VERSION="$DSH_VERSION" \
  -t "dsh-admin:${DSH_VERSION}" .
```

- 构建期必须保持真实门禁：类型检查（含 `scripts/check-syntax.mjs`）、Rstest、Rsbuild 打包、`smoke-server.mjs`（含真实 PTY WebSocket 回显）、`verify-env.sh`、`verify-dsh-boot.mjs` 与 `verify-entrypoint.sh` 任一失败都必须使 `docker build` 返回非零退出状态；不得使用 `.unref()` 后提前正常退出或裸 `|| true` 吞掉前序失败。
- Dockerfile 按官方最佳实践维护：多阶段构建、依赖清单先于源码拷贝、RUN 合并与同层清理、`--mount=type=cache` 复用 npm 缓存、`--mount=type=bind` 临时注入自检脚本；不得把构建期临时文件写入镜像层。

## 代码规范

代码按 `ai-std-js-spec`、`ai-std-react-spec`、`ai-std-front-spec`、`ai-std-css-spec` 编写，文档按 `ai-std-doc-spec` 编写并跑官方核对器（在各自技能包目录内执行 `node scripts/...`，不写个人机器绝对路径）。

- 独立函数：普通函数、私有辅助、工具函数、Hook 与测试辅助一律用 `const` 箭头函数；不使用命名函数声明或函数表达式。
- React 组件：页面与 UI 组件用 `export function ComponentName(props)`；同文件内部子组件若作为 JSX 组件标签使用必须定义在模块顶层（避免每次渲染生成新组件类型导致子树卸载），或用普通 `const` 渲染函数返回 JSX 片段；错误边界用类组件。
- Hooks 顺序：所有 `useState`、`useEffect`、`useCallback` 等 Hook 必须放在组件条件 `return` 之前调用，保证每次渲染 Hook 顺序一致。
- Props 声明：用 `interface` 声明 Props 字段类型，不用内联对象类型字面量；回调属性按 `onX` 命名，事件处理器按 `handleX` 命名。
- 括号与大括号：箭头参数一律加括号；`if`、`else`（非 `else if`）、`for`、`while`、`try`、`catch` 一律带大括号，即使只有一句 `return`。
- 参数数量：函数参数达到 4 个时改用具名对象参数；外层参数名用 `params` 或 `opts` 并在首行解构，避免与子参数同名自遮蔽；注意官方注释检查器对解构参数名解析有限制，保留具名参数写法。
- 类型规范：对象形状用 `interface`；联合、映射与函数别名用 `type`；禁用显式 `any`；异常捕获后用 `instanceof Error` 收窄；只导类型使用 `import type`；前端组件不得从后端 `src/server` 导入运行时或类型文件（共享类型放 `src/web/shared/types.ts`）。
- 导入分组：框架运行时第一组、第三方第二组、`@/` 别名第三组、相对路径第四组，组间空行；只导类型时写 `import type`。
- 注释规范：文件首行 `//` 说明职责；仅对不易自明的导出函数、组件、关键数据结构与判断写 `/** */` 或 `//` 说明意图、条件与约束，有参数或返回值时按需补充 `@param`/`@returns`。禁止生成「字段配置」「用于当前步骤处理」「尝试执行下方操作」「渲染 xxx 组件」等复述式占位注释，不要求为局部变量、普通对象字段、每个分支与自明导出声明机械补注释。
- npm 11 脚本许可：项目级 `npm ci` / `npm install` 禁止 CLI `--allow-scripts`（会报 `EALLOWSCRIPTS`），本地安装许可写 `package.json` 的 `allowScripts` 字段（值形如 `{ "node-pty": true }`）；全局 `npm install -g` 可用 CLI `--allow-scripts`。

## 镜像资源

为控制镜像体积、启动开销与运行内存，修改 Dockerfile 或编排逻辑时遵守以下原则：

- 镜像瘦身：默认保留六大语言核心编译运行能力（C/C++ 用 `build-base` gcc/g++，Java 用 OpenJDK + Maven，Go、Rust、Python、Node），不默认加回 `gradle`、`clang/lld`、`gdb`、大体积 GPU 驱动、`ffmpeg` 等非核心大依赖；确需补充的包放入 `EXTRA_APK_PACKAGES` 参数供构建方自选。
- 预装副本布局：镜像预装 DSH 只存一份在 `/app/preset-dsh/<版本>`，启动入口脚本与服务端 `ensurePresetProgram` 负责在 `/usr/local/opt/dsh` 缺失时恢复；这样既不双份占用镜像，又能抵御外部挂载卷遮盖。
- 硬链接合并：默认插件种子 `seed` 与 pnpm store 必须在同一 `COPY` 树内组装，种子用硬链接方式关联 store，store 最终路径固定为 `/app/pnpm-store`；不得分多条独立 `COPY` 拆散硬链接关系。
- 内置组件种子：`scripts/build-seed.mjs` 在 profile 初始化后把 DSH 官方可选组件清单中的常用项写入 `dsh.profile.bundles`，并过滤 6 个默认停用组件；新增或调整默认内置组件时必须同步更新本件与对应文档。
- `root` 持久化：`/root` 下运行时写入的配置与数据目录（`.m2`、`.ssh`、`.gitconfig`、`.npmrc`、`.config`、`.local`、`.mnemon`、`.cache`、`.npm`、`.docker`、`.bash_history`）由入口脚本链接到 `/data/home` 对应项；新增持久化项时在 `docker-entrypoint.sh` 清单与文档表格中同步登记。
- 内存与启动：管理服务 CMD 保持 `--max-old-space-size=192`；DSH 子进程堆上限默认 `1024` MB 可由 `DSH_MAX_OLD_SPACE_MB` 调整；工具链探测保持并发上限 `2` 并延迟启动不抢 DSH 启动资源；任务内存日志上限保持有界；PTY 无连接会话 `5` 分钟自动回收。
- 内存可观测：新增或调整 `/api/metrics/memory` 与「运行概览」内存卡片时保持管理服务、DSH 主进程、插件子进程分开统计，方便用户直接定位内存来源。

## 架构地图

后端共 21 个平铺模块（含内存分解模块 `metrics.ts`），前端按功能目录组织，详细职责表见 [模块设计](docs/模块设计.md)。

- 入口分流：`src/server/index.ts` 使用原生 HTTP 服务挂 Hono `getRequestListener` 与 `http-proxy`；非 `/__admin` 路径转发给 DSH，`/__admin/api/terminal/ws` 升级请求交给 `terminal.ts`；默认不自动启动 DSH。
- 编排核心：`services.ts` 串行生命周期队列与环境锁；`versions.ts` 程序库与环境目录原语及预装自愈；`plugins.ts` 官方 CLI 与补丁合并；`storage.ts` 占用统计与清理。
- 文件与终端：`files.ts` 目录与文件 CRUD 及根目录删除保护；`terminal.ts` PTY 会话池与 WebSocket 协议；前端文件页拆为 `FilesPage.tsx`（列表与标签容器）、`DirectoryTree.tsx`（左树）、`FileEditorPanel.tsx`（内嵌编辑器）与 `TextFileDialog.tsx`（弹窗编辑）。

## 踩坑记录

以下问题均已在实测中定位根因，修改对应模块时不得退回旧写法。

- koffi musl 二进制：镜像含 `gcompat` 时会误加载 glibc 版 `koffi.node` 导致 `SIGABRT`；构建、恢复预装与在线安装后都必须做 musl 覆盖对齐。
- store 路径一致：`build-seed.mjs` 写入 `.modules.yaml` 的 store 路径必须与运行期 `PNPM_STORE_DIR` 完全一致（当前 `/app/pnpm-store`），否则插件安装报 `ERR_PNPM_UNEXPECTED_STORE`。
- 硬链接截断写：对通过 `cp -al` 建立的硬链接文件直接原地覆盖写会联动修改共享 inode；需要独立替换文件时先删再写或使用原子写。
- DSH 启动参数：统一用 `process.execPath` 调 `<pkg>/lib/bin.js`，不使用改名后失效的 `bin/dsh` 软链。
- token 时序窗口：DSH HTTP 端口比 token 日志早约 1 秒响应；必须保留 `dsh.ts` 与 `proxy.ts` 中的等待轮询和自动刷新过渡页。
- 目录大小求和：并发统计目录字节数使用 `Promise.all` 先取数组再 `.reduce()`，禁止并发循环 `total += await ...`。
- 环境视图字段：`listEnvironmentsView` 返回对象的 `id` 是 `cfg.environments` 的键名，前端统一用 `env.id` 作为接口路径参数；`allocateEnvId` 默认以版本号或名称生成 ID 前缀属正常设计。
- ESM 加载 CJS：`terminal.ts` 通过 `createRequire` 加载 CommonJS 的 `node-pty` 保证 ESM 下拿到 `spawn` 导出。
- Hono 5 升级：Hono 5 仅支持 ESM 且要求 Node 22.12 以上；`@hono/node-server` 2.x 的 peer 依赖同时兼容 Hono 4 与 5，升级后必须通过阶段一类型检查、测试与冒烟验证。

## 交付验收

交付前必须逐项核对以下结果：

- 全量 `docker build`（标签与 `DSH_VERSION` 一致）在目标构建环境退出状态为 `0`，全部构建期自检通过。
- 阶段一 `docker build --target web-builder` 退出状态为 `0`，类型检查、测试、打包与冒烟通过。
- 注释质量以可读性为准：不得残留复述式占位注释；CSS 注释检查与文档 `lint_doc.ts` 退出状态为 `0`（文档中无个人机器写死路径、无禁词弱词、无失效链接）。官方 `check_comments.ts` 会机械要求局部变量、普通对象字段与每个判断逐项注释，其「缺上方注释」结果不作为交付门槛。
- 干净容器实测核心链路：默认不自动启动 DSH、登录、手动启动 DSH、四字菜单与默认收起子菜单、固定中文无英文入口、文件双栏树与内嵌编辑保存、终端执行命令、工具配置保存与历史恢复、默认 16 个第三方插件、默认启用常用官方内置组件且 6 个指定内置组件停用、Helm 可用、挂载空目录覆盖时预装版本自动恢复、`/root` 数据写入卷持久化、内存分解卡片正确展示。
