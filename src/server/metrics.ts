// metrics.ts 模块：通过读取 Linux /proc 分解统计管理服务、DSH 主进程与各插件子进程的内存占用
import fs from 'node:fs';

// 单个进程的内存明细记录
export interface MemoryProcessItem {
  /** 进程号 */
  pid: number;
  /** 进程归属分类 */
  kind: 'management' | 'dsh-main' | 'plugin' | 'terminal' | 'other';
  /** 可读来源标签（含插件名或进程用途） */
  label: string;
  /** 常驻内存占用字节数 */
  rssBytes: number;
}

// 容器内存分解汇总结构
export interface MemoryBreakdown {
  /** 管理服务进程常驻内存字节数 */
  managementRss: number;
  /** 管理服务 V8 堆已用内存字节数 */
  managementHeap: number;
  /** DSH 主进程常驻内存字节数 */
  dshMainRss: number;
  /** 插件派生 sidecar 与子进程合计常驻内存字节数 */
  pluginTotalRss: number;
  /** Web 终端 bash 会话合计常驻内存字节数 */
  terminalTotalRss: number;
  /** 其余辅助进程合计常驻内存字节数 */
  otherTotalRss: number;
  /** 容器内全部可见进程常驻内存总和 */
  totalRss: number;
  /** 按常驻内存从大到小排列的主要进程明细 */
  topProcesses: MemoryProcessItem[];
  /** 采样时间戳（毫秒） */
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

const classifyProcess = (pid: number, cmdline: string): { kind: MemoryProcessItem['kind']; label: string } => {
  if (pid === process.pid || cmdline.includes('/app/server.js')) {
    return { kind: 'management', label: '管理服务（Hono 后端）' };
  }
  if (cmdline.includes('lib/bin.js web') || cmdline.includes('dsh/lib/bin.js')) {
    return { kind: 'dsh-main', label: 'DSH 主进程（含已加载插件）' };
  }
  if (/^(\/\S*\/)?bash\b/.test(cmdline) || /^bash\b/.test(cmdline)) {
    return { kind: 'terminal', label: '终端会话（Bash）' };
  }
  const nm = cmdline.match(/node_modules\/(@[^/]+\/[^/]+|[^/@][^/]*)/);
  if (nm) {
    const pkg = nm[1];
    const tail = cmdline.split(/\s+/).find((a) => /\.(m?js|cjs)$/.test(a));
    const base = tail ? tail.split('/').pop() || '' : '';
    const suffix = base && base !== 'index.js' ? `（${base}）` : '';
    return { kind: 'plugin', label: `插件子进程：${pkg}${suffix}` };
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
    // 非 Linux 环境（如开发态 Windows）无 /proc 时回退到本进程统计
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
    const { kind, label } = classifyProcess(pid, cmdline);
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
