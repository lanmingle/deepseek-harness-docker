// 独立「运行日志」菜单页：加载历史日志并通过 SSE 实时追加，支持来源与关键字筛选、暂停滚动、清屏与下载
import { useEffect, useRef, useState, type UIEvent } from 'react';

import { API_BASE } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';

interface LogLine {
  id: number;
  seq?: number;
  source: string;
  text: string;
}

interface RecentLogItem {
  seq?: number;
  source?: string;
  line?: string;
}

interface RecentLogsPayload {
  lines?: string[];
  items?: RecentLogItem[];
  nextSeq?: number;
}

export function LogsPage() {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [pause, setPause] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);
  const lastSeqRef = useRef(0);
  const clearSeqRef = useRef(0);
  const stickRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    let historyReady = false;
    const pending: LogLine[] = [];
    const pushLine = (item: LogLine): void => {
      setLines((prev) => [...prev.slice(-1999), item]);
    };
    // 先拉取后端内存中的最近历史日志，SSE 先到的实时日志暂存后按 seq 去重合并
    const startClearSeq = clearSeqRef.current;
    request<RecentLogsPayload>('/logs/recent').then((r) => {
      if (cancelled) {
        return;
      }
      if (clearSeqRef.current !== startClearSeq) {
        // 历史请求在途期间用户已清空显示：丢弃历史并直接进入实时追加模式
        historyReady = true;
        pending.length = 0;
        return;
      }
      const historyItems: LogLine[] = [];
      let historyMaxSeq = 0;
      if (Array.isArray(r.items)) {
        for (const item of r.items) {
          if (!item || typeof item.line !== 'string') {
            continue;
          }
          seqRef.current += 1;
          const seq = typeof item.seq === 'number' ? item.seq : undefined;
          if (seq !== undefined && seq > historyMaxSeq) {
            historyMaxSeq = seq;
          }
          historyItems.push({ id: seqRef.current, seq, source: item.source || 'dsh', text: item.line });
        }
      } else {
        const legacyLines = Array.isArray(r.lines) ? r.lines : [];
        for (const text of legacyLines) {
          seqRef.current += 1;
          historyItems.push({ id: seqRef.current, source: text.startsWith('[manager]') ? 'manager' : 'dsh', text });
        }
      }
      const serverLastSeq = typeof r.nextSeq === 'number' && r.nextSeq > 0 ? r.nextSeq - 1 : 0;
      const maxSeq = Math.max(historyMaxSeq, serverLastSeq, lastSeqRef.current);
      let nextLastSeq = maxSeq;
      const extra: LogLine[] = [];
      for (const p of pending) {
        if (p.seq !== undefined) {
          if (p.seq <= maxSeq) {
            continue;
          }
          if (p.seq > nextLastSeq) {
            nextLastSeq = p.seq;
          }
        }
        extra.push(p);
      }
      lastSeqRef.current = nextLastSeq;
      historyReady = true;
      setLines([...historyItems, ...extra].slice(-2000));
      pending.length = 0;
    }).catch(() => {
      if (cancelled) {
        return;
      }
      if (clearSeqRef.current !== startClearSeq) {
        historyReady = true;
        pending.length = 0;
        return;
      }
      historyReady = true;
      setLines((prev) => [...prev, ...pending].slice(-2000));
      pending.length = 0;
    });

    const es = new EventSource('/__admin/api/events');
    es.addEventListener('log', (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data) as { source?: string; line?: string; seq?: number };
        if (typeof d.line !== 'string') {
          return;
        }
        const seq = typeof d.seq === 'number' ? d.seq : undefined;
        if (historyReady) {
          // 历史与已展示日志按 seq 游标去重，避免快照与 SSE 重叠区间重复
          if (seq !== undefined && seq <= lastSeqRef.current) {
            return;
          }
        } else if (seq !== undefined && pending.some((p) => p.seq === seq)) {
          return;
        }
        seqRef.current += 1;
        const item: LogLine = { id: seqRef.current, seq, source: d.source || 'dsh', text: d.line };
        // 历史尚未就绪时先暂存，待历史返回后按 seq 去重合并
        if (!historyReady) {
          pending.push(item);
          return;
        }
        if (seq !== undefined && seq > lastSeqRef.current) {
          lastSeqRef.current = seq;
        }
        pushLine(item);
      } catch {
        // 忽略非 JSON 格式的日志事件载荷
      }
    });
    return () => {
      cancelled = true;
      es.close();
    };
  }, []);

  useEffect(() => {
    if (!pause && boxRef.current && stickRef.current) {
      boxRef.current.scrollTop = boxRef.current.scrollHeight;
    }
  }, [lines, pause]);

  const handleScroll = (e: UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const handlePauseChange = (checked: boolean): void => {
    // 取消暂停时恢复自动吸底，暂停期间保留用户当前滚动位置
    if (!checked) {
      stickRef.current = true;
    }
    setPause(checked);
  };

  const handleClear = (): void => {
    // 记录清空代次使在途历史响应失效，并重置吸底状态
    clearSeqRef.current += 1;
    stickRef.current = true;
    setLines([]);
  };

  const kw = keyword.trim().toLowerCase();
  const filtered = lines.filter((l) => {
    if (sourceFilter === 'stdout' && l.source !== 'dsh') {
      return false;
    }
    if (sourceFilter === 'stderr' && l.source !== 'dsh-err') {
      return false;
    }
    if (sourceFilter === 'manager' && l.source !== 'manager') {
      return false;
    }
    return !kw || l.text.toLowerCase().includes(kw);
  });

  return (
    <Card title="运行日志" actions={<>
      <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="输入关键字过滤" className="!w-48" />
      <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
        <option value="all">全部来源</option>
        <option value="stdout">DSH 标准输出</option>
        <option value="stderr">错误输出</option>
        <option value="manager">管理服务</option>
      </Select>
      <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={pause} onChange={(e) => handlePauseChange(e.target.checked)} />暂停自动滚动</label>
      <Button size="sm" onClick={handleClear}>清空显示</Button>
      <a href={`${API_BASE}/storage/download-log`} className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700">下载日志</a>
    </>}>
      <p className="text-xs text-slate-500 mb-3">实时展示 DSH 与管理服务输出，支持按来源与关键字筛选、暂停滚动与下载完整日志文件。</p>
      <div ref={boxRef} onScroll={handleScroll} className="bg-slate-900 text-slate-100 font-mono text-xs p-3 rounded-lg h-[65vh] overflow-y-auto whitespace-pre-wrap leading-relaxed">
        {filtered.map((l) => <div key={l.id} className={l.source === 'dsh-err' ? 'text-red-300' : l.source === 'manager' ? 'text-blue-300' : ''}>{l.text}</div>)}
      </div>
    </Card>
  );
}
