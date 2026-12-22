// 工具链探测：低并发收集容器内语言与工具版本并广播
import { spawn } from 'node:child_process';
import fs from 'node:fs';

import { broadcast } from './events';

let state: { loading: boolean; items: { name: string; version: string }[] } = { loading: true, items: [] };
let started = false;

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

const probeOne = (cmd: string, args: string[]): Promise<string> => {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    } catch { return resolve('未安装'); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { } resolve('超时'); }, 9000);
    child.stdout?.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr?.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve('未安装'); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) {
        return resolve('不可用');
      }
      const lines = out.split('\n').map((s) => s.trim()).filter(Boolean);
      const pick = lines.find((l) => /Gradle\s/i.test(l) || /version/i.test(l) || /^\d+\.\d+/.test(l) || /^openjdk/i.test(l)) || lines[0] || '';
      resolve(pick.slice(0, 80) || '已安装');
    });
  });
};

export const initToolchains = (): void => {
  if (started) {
    return;
  }
  started = true;
  void collectToolchains();
};

export const collectToolchains = async (): Promise<void> => {
  state = { loading: true, items: state.items };
  // 限制并发为 2 个探测子进程，避免启动阶段同时拉起大量 java/mvn 探测进程挤占内存与 CPU
  const results: { name: string; version: string }[] = new Array(PROBES.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < PROBES.length) {
      const idx = cursor++;
      const p = PROBES[idx];
      results[idx] = { name: p.name, version: await probeOne(p.cmd, p.args) };
    }
  };
  await Promise.all([worker(), worker()]);
  state = { loading: false, items: results };
  broadcast('toolchains', state);
};

export const getToolchains = () => {
  return state;
};

export const getHostEnvironmentSummary = () => {
  const cfgEnv = process.env.ADMIN_PASSWORD;
  return {
    tz: process.env.TZ || 'UTC',
    lang: process.env.LANG || '',
    port: Number(process.env.PORT) || 3080,
    dshPort: Number(process.env.DSH_PORT) || 3079,
    dataDir: process.env.DATA_DIR || '/data',
    workDir: process.env.WORK_DIR || '/work',
    dshInstallDir: process.env.DSH_INSTALL_DIR || '/usr/local/opt/dsh',
    adminPasswordEnvSet: Boolean(cfgEnv),
    dshTokenEnvSet: Boolean(process.env.DSH_TOKEN || process.env.DSH_TOKEN_FILE),
    dockerSocketAvailable: fs.existsSync('/var/run/docker.sock') || Boolean(process.env.DOCKER_HOST),
  };
};
