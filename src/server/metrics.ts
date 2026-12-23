// 内存分解统计：在 Linux 下读取 /proc，按 PPID 进程树归类管理服务、DSH 主进程、插件、终端与其他进程
import fs from 'node:fs';

import { getDshStatus } from './dsh';
import { getTerminalPtyPids } from './terminal';

export interface MemoryProcessItem {
  pid: number;
  kind: 'management' | 'dsh-main' | 'plugin' | 'terminal' | 'other';
  label: string;
  rssBytes: number;
}

export interface MemoryBreakdown {
  managementRss: number;
  /** 管理服务 V8 堆已用内存字节数 */
  managementHeap: number;
  dshMainRss: number;
  /** 插件派生 sidecar 与子进程合计常驻内存字节数 */
  pluginTotalRss: number;
  terminalTotalRss: number;
  otherTotalRss: number;
  /** 容器内全部可见进程 RSS 总和，共享内存页会被重复计数 */
  totalRss: number;
  topProcesses: MemoryProcessItem[];
  updatedAt: number;
}

const readRssBytes = (pid: number): number => {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = status.match(/VmRSS:\s+(\d+)\s*kB/i);
    return m ? Number(m[1]) * 1024 : 0;
  } catch {
    return 0;
  }
};

// 读取 /proc/<pid>/stat 中的 PPID：进程名可能含空格和括号，需从最后一个 ')' 后切分
const readPpid = (pid: number): number | null => {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeIdx = raw.lastIndexOf(')');
    if (closeIdx === -1) {
      return null;
    }
    const fields = raw.slice(closeIdx + 1).trim().split(/\s+/);
    // fields[0] 为 state，fields[1] 为 ppid
    const ppid = Number(fields[1]);
    return Number.isInteger(ppid) && ppid >= 0 ? ppid : null;
  } catch {
    return null;
  }
};

const collectSubtree = (root: number, children: Map<number, number[]>): Set<number> => {
  const result = new Set<number>();
  if (!Number.isInteger(root) || root <= 0) {
    return result;
  }
  const stack: number[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (result.has(cur)) {
      continue;
    }
    result.add(cur);
    for (const child of children.get(cur) || []) {
      if (!result.has(child)) {
        stack.push(child);
      }
    }
  }
  return result;
};

const extractNodeModuleName = (cmdline: string): string | null => {
  const match = cmdline.match(/(?:^|[\s/])node_modules\/(@[^/\s]+\/[^/\s]+|[^/\s@][^/\s]*)/);
  return match ? match[1] : null;
};

const labelFromPluginCmdline = (cmdline: string): string => {
  const pkg = extractNodeModuleName(cmdline);
  if (pkg) {
    const tail = cmdline.split(/\s+/).find((a) => /\.(m?js|cjs)$/.test(a));
    const base = tail ? tail.split('/').pop() || '' : '';
    const suffix = base && base !== 'index.js' ? `（${base}）` : '';
    return `插件子进程：${pkg}${suffix}`;
  }
  const first = cmdline.split(/\s+/).filter(Boolean)[0] || '';
  const base = (first.split('/').pop() || '').slice(0, 40);
  return base ? `插件子进程：${base}` : '插件子进程';
};

interface ClassifyContext {
  dshPid: number | null;
  dshTree: Set<number>;
  terminalTree: Set<number>;
  ptyRoots: Set<number>;
}

const classifyProcess = (pid: number, cmdline: string, ctx: ClassifyContext): { kind: MemoryProcessItem['kind']; label: string } => {
  if (pid === process.pid) {
    return { kind: 'management', label: '管理服务（Hono 后端）' };
  }
  if (ctx.terminalTree.has(pid)) {
    const first = cmdline.split(/\s+/).filter(Boolean)[0] || '';
    const base = first.split('/').pop() || '';
    if (ctx.ptyRoots.has(pid) || base === 'bash' || base === 'sh') {
      return { kind: 'terminal', label: '终端会话（Bash）' };
    }
    return { kind: 'terminal', label: `终端会话子进程：${base.slice(0, 40)}` };
  }
  if (ctx.dshPid !== null && pid === ctx.dshPid) {
    return { kind: 'dsh-main', label: 'DSH 主进程（含已加载插件）' };
  }
  if (ctx.dshTree.has(pid)) {
    return { kind: 'plugin', label: labelFromPluginCmdline(cmdline) };
  }
  if (/^(\/\S*\/)?bash\b/.test(cmdline) || /^bash\b/.test(cmdline)) {
    return { kind: 'terminal', label: '终端会话（Bash）' };
  }
  const nm = extractNodeModuleName(cmdline);
  if (nm) {
    const tail = cmdline.split(/\s+/).find((a) => /\.(m?js|cjs)$/.test(a));
    const base = tail ? tail.split('/').pop() || '' : '';
    const suffix = base && base !== 'index.js' ? `（${base}）` : '';
    return { kind: 'plugin', label: `插件子进程：${nm}${suffix}` };
  }
  if (cmdline.includes('chromium') || cmdline.includes('Xvfb')) {
    return { kind: 'plugin', label: cmdline.includes('Xvfb') ? '虚拟显示服务（Xvfb）' : 'Chromium 浏览器进程' };
  }
  return { kind: 'other', label: cmdline.split(/\s+/).slice(0, 2).join(' ').slice(0, 60) || '系统辅助进程' };
};

export const getMemoryBreakdown = (): MemoryBreakdown => {
  const mem = process.memoryUsage();
  const items: MemoryProcessItem[] = [];
  let pids: string[] = [];
  try {
    pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    // 无 /proc（如 Windows 开发态）时回退到仅统计当前进程
    return {
      managementRss: mem.rss,
      managementHeap: mem.heapUsed,
      dshMainRss: 0,
      pluginTotalRss: 0,
      terminalTotalRss: 0,
      otherTotalRss: 0,
      totalRss: mem.rss,
      topProcesses: [{ pid: process.pid, kind: 'management', label: '管理服务（当前进程）', rssBytes: mem.rss }],
      updatedAt: Date.now(),
    };
  }

  // 先构建完整 PPID 进程树，再分别收集 DSH 主进程与 PTY 根 PID 的后代用于归类
  const children = new Map<number, number[]>();
  for (const p of pids) {
    const pid = Number(p);
    const ppid = readPpid(pid);
    if (ppid === null || ppid <= 0) {
      continue;
    }
    const list = children.get(ppid);
    if (list) {
      list.push(pid);
    } else {
      children.set(ppid, [pid]);
    }
  }

  let dshPid: number | null = null;
  try {
    const status = getDshStatus();
    if (typeof status.pid === 'number' && status.pid > 0 && status.pid !== process.pid) {
      dshPid = status.pid;
    }
  } catch {
    dshPid = null;
  }

  let ptyRoots: number[] = [];
  try {
    ptyRoots = getTerminalPtyPids();
  } catch {
    ptyRoots = [];
  }
  const ptyRootSet = new Set<number>(ptyRoots.filter((pid) => Number.isInteger(pid) && pid > 0));
  const terminalTree = new Set<number>();
  for (const root of ptyRootSet) {
    for (const pid of collectSubtree(root, children)) {
      terminalTree.add(pid);
    }
  }
  const dshTree = dshPid !== null ? collectSubtree(dshPid, children) : new Set<number>();
  const ctx: ClassifyContext = { dshPid, dshTree, terminalTree, ptyRoots: ptyRootSet };

  for (const p of pids) {
    const pid = Number(p);
    const rssBytes = readRssBytes(pid);
    if (rssBytes <= 0) {
      continue;
    }
    let cmdline = '';
    try {
      cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    } catch {
      cmdline = '';
    }
    if (!cmdline) {
      continue;
    }
    const { kind, label } = classifyProcess(pid, cmdline, ctx);
    items.push({ pid, kind, label, rssBytes });
  }

  items.sort((a, b) => b.rssBytes - a.rssBytes);
  const sumOf = (k: MemoryProcessItem['kind']): number => items.filter((i) => i.kind === k).reduce((acc, i) => acc + i.rssBytes, 0);
  const totalRss = items.reduce((acc, i) => acc + i.rssBytes, 0);
  return {
    managementRss: sumOf('management') || mem.rss,
    managementHeap: mem.heapUsed,
    dshMainRss: sumOf('dsh-main'),
    pluginTotalRss: sumOf('plugin'),
    terminalTotalRss: sumOf('terminal'),
    otherTotalRss: sumOf('other'),
    totalRss,
    topProcesses: items.filter((i) => i.rssBytes >= 1024 * 1024).slice(0, 14),
    updatedAt: Date.now(),
  };
};
