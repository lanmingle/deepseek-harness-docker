// metrics.ts 模块：通过读取 Linux /proc 分解统计管理服务、DSH 主进程与各插件子进程的内存占用
import fs from 'node:fs';

// 单个进程的内存明细记录
/** 执行对应的处理逻辑。
 */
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
/** 执行对应的处理逻辑。
 */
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

/** readRssBytes 处理逻辑。
 * @param pid pid 入参
 * @returns 处理结果
 */
const readRssBytes = (pid: number): number => {
  // 当前语句或控制分支的作用说明
  try {
    // 当前语句或控制分支的作用说明
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    // 当前语句或控制分支的作用说明
    const m = status.match(/VmRSS:\s+(\d+)\s*kB/i);
    return m ? Number(m[1]) * 1024 : 0;
  // 当前语句或控制分支的作用说明
  } catch {
    return 0;
  }
};

/** classifyProcess 处理逻辑。
 * @param pid pid 入参
 * @param cmdline cmdline 入参
 */
const classifyProcess = (pid: number, cmdline: string): { kind: MemoryProcessItem['kind']; label: string } => {
  /** if  字段配置 */
  if (pid === process.pid || cmdline.includes('/app/server.js')) {
    return { kind: 'management', label: '管理服务（Hono 后端）' };
  }
  /** if  字段配置 */
  if (cmdline.includes('lib/bin.js web') || cmdline.includes('dsh/lib/bin.js')) {
    return { kind: 'dsh-main', label: 'DSH 主进程（含已加载插件）' };
  }
  /** if  字段配置 */
  if (/^(\/\S*\/)?bash\b/.test(cmdline) || /^bash\b/.test(cmdline)) {
    return { kind: 'terminal', label: '终端会话（Bash）' };
  }
  // 当前语句或控制分支的作用说明
  const nm = cmdline.match(/node_modules\/(@[^/]+\/[^/]+|[^/@][^/]*)/);
  /** if  字段配置 */
  if (nm) {
    // 当前语句或控制分支的作用说明
    const pkg = nm[1];
    // 当前语句或控制分支的作用说明
    const tail = cmdline.split(/\s+/).find((a) => /\.(m?js|cjs)$/.test(a));
    // 当前语句或控制分支的作用说明
    const base = tail ? tail.split('/').pop() || '' : '';
    // 当前语句或控制分支的作用说明
    const suffix = base && base !== 'index.js' ? `（${base}）` : '';
    return { kind: 'plugin', label: `插件子进程：${pkg}${suffix}` };
  }
  /** if  字段配置 */
  if (cmdline.includes('chromium') || cmdline.includes('Xvfb')) {
    return { kind: 'plugin', label: cmdline.includes('Xvfb') ? '虚拟显示服务（Xvfb）' : 'Chromium 浏览器进程' };
  }
  return { kind: 'other', label: cmdline.split(/\s+/).slice(0, 2).join(' ').slice(0, 60) || '系统辅助进程' };
};

/** getMemoryBreakdown 处理逻辑。
 * @returns 处理结果
 */
export const getMemoryBreakdown = (): MemoryBreakdown => {
  // 当前语句或控制分支的作用说明
  const mem = process.memoryUsage();
  // 当前语句或控制分支的作用说明
  const items: MemoryProcessItem[] = [];
  // 当前语句或控制分支的作用说明
  let pids: string[] = [];
  // 当前语句或控制分支的作用说明
  try {
    pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  // 当前语句或控制分支的作用说明
  } catch {
    // 非 Linux 环境（如开发态 Windows）无 /proc 时回退到本进程统计
    return {
      /** managementRss 字段配置 */
      managementRss: mem.rss,
      /** managementHeap 字段配置 */
      managementHeap: mem.heapUsed,
      /** dshMainRss 字段配置 */
      dshMainRss: 0,
      /** pluginTotalRss 字段配置 */
      pluginTotalRss: 0,
      /** terminalTotalRss 字段配置 */
      terminalTotalRss: 0,
      /** otherTotalRss 字段配置 */
      otherTotalRss: 0,
      /** totalRss 字段配置 */
      totalRss: mem.rss,
      /** topProcesses 字段配置 */
      topProcesses: [{ pid: process.pid, kind: 'management', label: '管理服务（当前进程）', rssBytes: mem.rss }],
      /** updatedAt 字段配置 */
      updatedAt: Date.now(),
    };
  }

  /** for  字段配置 */
  for (const p of pids) {
    // 当前语句或控制分支的作用说明
    const pid = Number(p);
    // 当前语句或控制分支的作用说明
    const rssBytes = readRssBytes(pid);
    /** if  字段配置 */
    if (rssBytes <= 0) {
      continue;
    }
    // 当前语句或控制分支的作用说明
    let cmdline = '';
    // 当前语句或控制分支的作用说明
    try {
      cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    // 当前语句或控制分支的作用说明
    } catch {
      cmdline = '';
    }
    /** if  字段配置 */
    if (!cmdline) {
      continue;
    }
    // 当前语句或控制分支的作用说明
    const { kind, label } = classifyProcess(pid, cmdline);
    items.push({ pid, kind, label, rssBytes });
  }

  items.sort((a, b) => b.rssBytes - a.rssBytes);
  /** sumOf 处理逻辑。
   * @param k k 入参
   * @returns 处理结果
   */
  const sumOf = (k: MemoryProcessItem['kind']): number => items.filter((i) => i.kind === k).reduce((acc, i) => acc + i.rssBytes, 0);
  // 当前语句或控制分支的作用说明
  const totalRss = items.reduce((acc, i) => acc + i.rssBytes, 0);
  return {
    /** managementRss 字段配置 */
    managementRss: sumOf('management') || mem.rss,
    /** managementHeap 字段配置 */
    managementHeap: mem.heapUsed,
    /** dshMainRss 字段配置 */
    dshMainRss: sumOf('dsh-main'),
    /** pluginTotalRss 字段配置 */
    pluginTotalRss: sumOf('plugin'),
    /** terminalTotalRss 字段配置 */
    terminalTotalRss: sumOf('terminal'),
    /** otherTotalRss 字段配置 */
    otherTotalRss: sumOf('other'),
    totalRss,
    /** topProcesses 字段配置 */
    topProcesses: items.filter((i) => i.rssBytes >= 1024 * 1024).slice(0, 14),
    /** updatedAt 字段配置 */
    updatedAt: Date.now(),
  };
};
