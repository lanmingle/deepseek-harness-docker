// toolchains.ts 模块：封装该文件相关的类型、常量与函数实现
import { spawn } from 'node:child_process';
import fs from 'node:fs';

import { broadcast } from './events';

// 局部变量 state 用于当前步骤处理
let state: { loading: boolean; items: { name: string; version: string }[] } = { loading: true, items: [] };
// 局部变量 started 用于当前步骤处理
let started = false;

// 局部变量 PROBES 用于当前步骤处理
const PROBES: { name: string; cmd: string; args: string[] }[] = [
  { name: 'Node', cmd: 'node', args: ['-v'] },
  { name: 'npm', cmd: 'npm', args: ['-v'] },
  { name: 'pnpm', cmd: 'pnpm', args: ['--version'] },
  { name: 'Python', cmd: 'python3', args: ['--version'] },
  { name: 'pip', cmd: 'python3', args: ['-m', 'pip', '--version'] },
  { name: 'uv', cmd: 'uv', args: ['--version'] },
  { name: 'pytest', cmd: 'python3', args: ['-m', 'pytest', '--version'] },
  { name: 'Java', cmd: 'java', args: ['-version'] },
  { name: 'Maven', cmd: 'mvn', args: ['-v'] },
  { name: 'Go', cmd: 'go', args: ['version'] },
  { name: 'Rust', cmd: 'rustc', args: ['--version'] },
  { name: 'Cargo', cmd: 'cargo', args: ['--version'] },
  { name: 'GCC', cmd: 'gcc', args: ['--version'] },
  { name: 'Chromium', cmd: process.env.CHROME_BIN || '/usr/local/bin/chromium', args: ['--version'] },
  { name: 'Docker CLI', cmd: 'docker', args: ['--version'] },
  { name: 'kubectl', cmd: 'kubectl', args: ['version', '--client'] },
  { name: 'Helm', cmd: 'helm', args: ['version', '--short'] },
];

/** probeOne 函数的业务处理逻辑。
 * @param cmd 要执行的命令路径
 * @param args 命令参数数组
 * @returns 处理结果
 */
const probeOne = (cmd: string, args: string[]): Promise<string> => {
  return new Promise((resolve) => {
    // 待输出或返回的数据，供后续处理使用
    let out = '';
    // 局部变量 child 用于当前步骤处理
    let child;
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { return resolve('未安装'); }
    // 局部变量 timer 用于当前步骤处理
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { } resolve('超时'); }, 9000);
    child.stdout?.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr?.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve('未安装'); });
    child.on('exit', (code) => {
      /** clearTimeout 字段配置 */
      clearTimeout(timer);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (code !== 0 && !out.trim()) {
        return resolve('不可用');
      }
      // 文本按行拆分后的数组，供后续处理使用
      const lines = out.split('\n').map((s) => s.trim()).filter(Boolean);
      // 局部变量 pick 用于当前步骤处理
      const pick = lines.find((l) => /Gradle\s/i.test(l) || /version/i.test(l) || /^\d+\.\d+/.test(l) || /^openjdk/i.test(l)) || lines[0] || '';
      /** resolve 字段配置 */
      resolve(pick.slice(0, 80) || '已安装');
    });
  });
};

/** initToolchains 函数的业务处理逻辑。
 */
export const initToolchains = (): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (started) {
    return;
  }
  started = true;
  void collectToolchains();
};

/** collectToolchains 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const collectToolchains = async (): Promise<void> => {
  state = { loading: true, items: state.items };
  // 限制并发为 2 个探测子进程，避免启动阶段同时拉起大量 java/mvn 探测进程挤占内存与 CPU
  const results: { name: string; version: string }[] = new Array(PROBES.length);
  // 当前语句或控制分支的作用说明
  let cursor = 0;
  /** worker 处理逻辑。
   * @returns 处理结果
   */
  const worker = async (): Promise<void> => {
    /** while  字段配置 */
    while (cursor < PROBES.length) {
      // 当前语句或控制分支的作用说明
      const idx = cursor++;
      // 当前语句或控制分支的作用说明
      const p = PROBES[idx];
      results[idx] = { name: p.name, version: await probeOne(p.cmd, p.args) };
    }
  };
  await Promise.all([worker(), worker()]);
  state = { loading: false, items: results };
  /** broadcast 字段配置 */
  broadcast('toolchains', state);
};

/** 读取并返回所需的getToolchains数据结果。
 */
export const getToolchains = () => {
  return state;
};

/** 读取并返回所需的getHostEnvironmentSummary数据结果。
 */
export const getHostEnvironmentSummary = () => {
  // 局部变量 cfgEnv 用于当前步骤处理
  const cfgEnv = process.env.ADMIN_PASSWORD;
  return {
    // 配置对象字段项
    /** tz 字段配置 */
    tz: process.env.TZ || 'UTC',
    // 配置对象字段项
    /** lang 字段配置 */
    lang: process.env.LANG || '',
    // 配置对象字段项
    /** port 字段配置 */
    port: Number(process.env.PORT) || 3080,
    // 配置对象字段项
    /** dshPort 字段配置 */
    dshPort: Number(process.env.DSH_PORT) || 3079,
    // 配置对象字段项
    /** dataDir 字段配置 */
    dataDir: process.env.DATA_DIR || '/data',
    // 配置对象字段项
    /** workDir 字段配置 */
    workDir: process.env.WORK_DIR || '/work',
    // 配置对象字段项
    /** dshInstallDir 字段配置 */
    dshInstallDir: process.env.DSH_INSTALL_DIR || '/usr/local/opt/dsh',
    // 配置对象字段项
    /** adminPasswordEnvSet 字段配置 */
    adminPasswordEnvSet: Boolean(cfgEnv),
    // 配置对象字段项
    /** dshTokenEnvSet 字段配置 */
    dshTokenEnvSet: Boolean(process.env.DSH_TOKEN || process.env.DSH_TOKEN_FILE),
    // 配置对象字段项
    /** dockerSocketAvailable 字段配置 */
    dockerSocketAvailable: fs.existsSync('/var/run/docker.sock') || Boolean(process.env.DOCKER_HOST),
  };
};
