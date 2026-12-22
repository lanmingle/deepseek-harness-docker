// 独立「运行日志」菜单页：加载历史日志并通过 SSE 实时追加，支持筛选、暂停滚动、清屏与下载
import { useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';

interface LogLine {
  id: number;
  source: string;
  text: string;
}

export function LogsPage() {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [pause, setPause] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let historyReady = false;
    const pending: LogLine[] = [];
    const pushLine = (item: LogLine): void => {
      setLines((prev) => [...prev.slice(-1999), item]);
    };
    // 先拉取后端内存中的最近历史日志，SSE 先到的实时日志暂存后合并避免丢失
    request<{ lines: string[] }>('/logs/recent').then((r) => {
      if (cancelled) {
        return;
      }
      const history = Array.isArray(r.lines) ? r.lines : [];
      // 历史行按内容识别管理服务前缀并标注来源
      const items: LogLine[] = history.map((text) => {
        seqRef.current += 1;
        return { id: seqRef.current, source: text.startsWith('[manager]') ? 'manager' : 'dsh', text };
      });
      historyReady = true;
      setLines([...items, ...pending].slice(-2000));
      pending.length = 0;
    }).catch(() => {
      if (cancelled) {
        return;
      }
      historyReady = true;
      setLines((prev) => [...prev, ...pending].slice(-2000));
      pending.length = 0;
    });

    const es = new EventSource('/__admin/api/events');
    es.addEventListener('log', (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data) as { source?: string; line?: string };
        if (typeof d.line !== 'string') {
          return;
        }
        seqRef.current += 1;
        const item: LogLine = { id: seqRef.current, source: d.source || 'dsh', text: d.line };
        // 历史尚未就绪时先暂存，待历史返回后按顺序合并
        if (!historyReady) {
          pending.push(item);
          return;
        }
        pushLine(item);
      } catch { }
    });
    return () => { cancelled = true; es.close(); };
  }, []);

  useEffect(() => {
    if (!pause && boxRef.current) {
      boxRef.current.scrollTop = boxRef.current.scrollHeight;
    }
  }, [lines, pause]);

  const filtered = lines.filter((l) => {
    if (sourceFilter === 'all') {
      return true;
    }
    if (sourceFilter === 'dsh') {
      return l.source === 'dsh' || l.source === 'dsh-err';
    }
    return l.source === 'manager';
  });

  return (
    <Card title="运行日志" actions={<>
      <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
        <option value="all">全部来源</option><option value="dsh">仅 DSH 输出</option><option value="manager">仅管理服务</option>
      </Select>
      <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} />暂停自动滚动</label>
      <Button size="sm" onClick={() => setLines([])}>清空显示</Button>
      <a href="/__admin/api/storage/download-log" className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700">下载日志</a>
    </>}>
      <p className="text-xs text-slate-500 mb-3">实时展示 DSH 与管理服务输出，支持按来源筛选、暂停滚动与下载完整日志文件。</p>
      <div ref={boxRef} className="bg-slate-900 text-slate-100 font-mono text-xs p-3 rounded-lg h-[65vh] overflow-y-auto whitespace-pre-wrap leading-relaxed">
        {filtered.map((l) => <div key={l.id} className={l.source === 'dsh-err' ? 'text-red-300' : l.source === 'manager' ? 'text-blue-300' : ''}>{l.text}</div>)}
      </div>
    </Card>
  );
}
