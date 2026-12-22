// 独立「运行日志」菜单页：加载历史日志并通过 SSE 实时追加，支持筛选、暂停滚动、清屏与下载
import { useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';

// 配置对象字段项
interface LogLine {
  // 配置对象字段项
  /** id 字段说明 */
  id: number;
  // 配置对象字段项
  /** source 字段说明 */
  source: string;
  // 配置对象字段项
  /** text 字段说明 */
  text: string;
}

/** 渲染 LogsPage 对应的 React 界面组件。
 */
export function LogsPage() {
  // 待处理的值，供后续处理使用
  const [lines, setLines] = useState<LogLine[]>([]);
  // 待处理的值，供后续处理使用
  const [sourceFilter, setSourceFilter] = useState('all');
  // 待处理的值，供后续处理使用
  const [pause, setPause] = useState(false);
  // 局部变量 boxRef 用于当前步骤处理
  const boxRef = useRef<HTMLDivElement>(null);
  // 局部变量 seqRef 用于当前步骤处理
  const seqRef = useRef(0);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 局部变量 cancelled 用于当前步骤处理
    let cancelled = false;
    // 先拉取后端内存中的最近历史日志填充面板
    request<{ lines: string[] }>('/logs/recent').then((r) => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (cancelled || !Array.isArray(r.lines)) {
        return;
      }
      /** setLines 字段配置 */
      setLines((prev) => {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (prev.length > 0) {
          return prev;
        }
        return r.lines.map((text) => { seqRef.current += 1; return { id: seqRef.current, source: 'dsh', text }; });
      });
    }).catch(() => { });

    // 局部变量 es 用于当前步骤处理
    const es = new EventSource('/__admin/api/events');
    es.addEventListener('log', (ev: MessageEvent) => {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 数据对象，供后续处理使用
        const d = JSON.parse(ev.data) as { source?: string; line?: string };
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (typeof d.line !== 'string') {
          return;
        }
        seqRef.current += 1;
        // 当前处理的条目对象，供后续处理使用
        const item: LogLine = { id: seqRef.current, source: d.source || 'dsh', text: d.line };
        /** setLines 字段配置 */
        setLines((prev) => [...prev.slice(-1999), item]);
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
    });
    /** return  字段配置 */
    return () => { cancelled = true; es.close(); };
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!pause && boxRef.current) {
      boxRef.current.scrollTop = boxRef.current.scrollHeight;
    }
  }, [lines, pause]);

  // 局部变量 filtered 用于当前步骤处理
  const filtered = lines.filter((l) => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (sourceFilter === 'all') {
      return true;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (sourceFilter === 'dsh') {
      return l.source === 'dsh' || l.source === 'dsh-err';
    }
    return l.source === 'manager';
  });

  /** return  字段配置 */
  return (
    <Card title="运行日志（实时滚动与历史输出）" actions={<>
      <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
        <option value="all">全部来源</option><option value="dsh">仅 DSH 输出</option><option value="manager">仅管理服务</option>
      </Select>
      <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} />暂停自动滚动</label>
      <Button size="sm" onClick={() => setLines([])}>清屏</Button>
      <a href="/__admin/api/storage/download-log" className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700">下载 dsh.log</a>
    </>}>
      <div ref={boxRef} className="bg-slate-900 text-slate-100 font-mono text-xs p-3 rounded-lg h-[65vh] overflow-y-auto whitespace-pre-wrap leading-relaxed">
        {filtered.map((l) => <div key={l.id} className={l.source === 'dsh-err' ? 'text-red-300' : l.source === 'manager' ? 'text-blue-300' : ''}>{l.text}</div>)}
      </div>
    </Card>
  );
}
