// 字节、时间与运行时长等格式化纯函数工具集

export const formatBytes = (bytes: number | null | undefined): string => {
  // 空值统一显示占位横线
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) {
    return '-';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 ** 2) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 ** 3) {
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
};

export const formatTime = (value: string | number | null | undefined, lang: 'zh' | 'en'): string => {
  if (!value) {
    return '-';
  }
  const d = new Date(value);
  // 非法日期输入安全回退占位
  if (Number.isNaN(d.getTime())) {
    return '-';
  }
  return d.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour12: false });
};

export const formatUptime = (seconds: number): string => {
  const sec = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}h ${m}m ${s}s`;
  }
  if (m > 0) {
    return `${m}m ${s}s`;
  }
  return `${s}s`;
};
