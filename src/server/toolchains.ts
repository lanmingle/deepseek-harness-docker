// 工具链探测：以并发上限 2 收集容器内语言与工具版本，按名称专属规则解析并广播
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

import { broadcast } from './events';
import { paths } from './paths';

let state: { loading: boolean; items: { name: string; version: string }[] } = { loading: true, items: [] };
let started = false;
let inflight: Promise<void> | null = null;
let runSeq = 0;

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

interface ProbeParseRule {
  re: RegExp;
  group?: number;
}

const PROBE_PARSE_RULES: Record<string, ProbeParseRule[]> = {
  Node: [{ re: /v?\d+\.\d+\.\d+[^\s]*/ }],
  npm: [{ re: /\d+\.\d+\.\d+[^\s]*/ }],
  pnpm: [{ re: /\d+\.\d+\.\d+[^\s]*/ }],
  Python: [{ re: /Python\s+([0-9][^\s]*)/i }],
  pip: [{ re: /pip\s+([0-9][^\s]*)/i }],
  uv: [{ re: /uv\s+([0-9][^\s]*)/i }],
  pytest: [{ re: /pytest\s+([0-9][^\s]*)/i }],
  Java: [
    { re: /openjdk version "([^"]+)"/i },
    { re: /java version "([^"]+)"/i },
    { re: /^openjdk\s+([0-9][^\s]*)/im },
    { re: /version\s+"?([0-9][^\s"]*)/i },
  ],
  Maven: [{ re: /^Apache Maven\s+([0-9][^\s]*)/im }],
  Go: [{ re: /go version go([^\s]+)/i }],
  Rust: [{ re: /rustc\s+([0-9][^\s]*)/i }],
  Cargo: [{ re: /cargo\s+([0-9][^\s]*)/i }],
  GCC: [
    { re: /\([^)]*\)\s*([0-9][^\s]*)/ },
    { re: /(\d+\.\d+(?:\.\d+)?)/ },
  ],
  Chromium: [{ re: /(?:Chromium|Chrome)\s+([0-9][^\s]*)/i }],
  'Docker CLI': [{ re: /Docker version\s+([0-9][^\s,]*)/i }],
  kubectl: [{ re: /Client Version:\s*([^\s]+)/i }],
  Helm: [{ re: /v?\d+\.\d+\.\d+[^\s]*/ }],
};

/** 按工具名称专属正则从探测输出提取版本文本，无法匹配时回退首条版本行。 */
export const parseProbeOutput = (name: string, out: string): string => {
  const text = String(out || '').replace(/\r/g, '');
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) {
    return '';
  }
  const rules = PROBE_PARSE_RULES[name] || [];
  for (const rule of rules) {
    const m = rule.re.exec(text);
    const value = m ? (m[rule.group ?? 1] ?? m[0]) : '';
    if (value) {
      return value.trim().slice(0, 80);
    }
  }
  const fallback = lines.find((l) => /version/i.test(l) || /^\d+\.\d+/.test(l) || /^openjdk/i.test(l)) || lines[0] || '';
  return fallback.slice(0, 80);
};

const probeOne = (name: string, cmd: string, args: string[]): Promise<string> => {
  return new Promise((resolve) => {
    let out = '';
    let child: ChildProcess;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    } catch {
      return resolve('未安装');
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { } resolve('超时'); }, 9000);
    child.stdout?.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr?.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve('未安装'); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) {
        return resolve('不可用');
      }
      const parsed = parseProbeOutput(name, out);
      resolve(parsed || '已安装');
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

export const collectToolchains = (): Promise<void> => {
  // 单飞复用同一探测 Promise，避免并发刷新突破探测并发上限或互相覆盖状态
  if (inflight) {
    return inflight;
  }
  const seq = ++runSeq;
  state = { loading: true, items: state.items };
  broadcast('toolchains', state);
  let run: Promise<void> = Promise.resolve();
  run = (async () => {
    try {
      // 并发限制为 2 个探测子进程，避免启动阶段同时拉起大量 java/mvn 探测进程挤占内存与 CPU
      const results: { name: string; version: string }[] = new Array(PROBES.length);
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < PROBES.length) {
          const idx = cursor++;
          const p = PROBES[idx];
          results[idx] = { name: p.name, version: await probeOne(p.name, p.cmd, p.args) };
        }
      };
      await Promise.all([worker(), worker()]);
      // 仅当本次仍是最新探测时回写状态并广播，避免旧结果覆盖新状态
      if (seq === runSeq) {
        state = { loading: false, items: results };
        broadcast('toolchains', state);
      }
    } catch {
      if (seq === runSeq) {
        state = { loading: false, items: state.items };
        broadcast('toolchains', state);
      }
    } finally {
      if (inflight === run) {
        inflight = null;
      }
    }
  })();
  inflight = run;
  return run;
};

export const getToolchains = () => {
  return state;
};

export const getHostEnvironmentSummary = () => {
  const cfgEnv = process.env.ADMIN_PASSWORD;
  return {
    tz: process.env.TZ || 'UTC',
    lang: process.env.LANG || '',
    port: paths.port,
    dshPort: paths.dshPort,
    dataDir: paths.dataDir,
    workDir: paths.workDir,
    dshInstallDir: paths.dshInstallDir,
    adminPasswordEnvSet: Boolean(cfgEnv),
    dshTokenEnvSet: Boolean(process.env.DSH_TOKEN || process.env.DSH_TOKEN_FILE),
    dockerSocketAvailable: fs.existsSync('/var/run/docker.sock') || Boolean(process.env.DOCKER_HOST),
  };
};
