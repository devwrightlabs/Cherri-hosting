import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, Search } from 'lucide-react';
import Button from '../ui/Button';
import type { DeploymentLogLine, LogLevel } from '../../types';

const LEVELS: Array<LogLevel | 'all'> = ['all', 'info', 'warn', 'error'];

interface LiveLogViewerProps {
  lines: DeploymentLogLine[];
  loading?: boolean;
  error?: string;
  emptyMessage?: string;
  onCopy?: () => void;
  onDownload?: () => void;
  downloading?: boolean;
}

export default function LiveLogViewer({
  lines,
  loading = false,
  error,
  emptyMessage = 'Log lines will show up here as this version publishes.',
  onCopy,
  onDownload,
  downloading = false,
}: LiveLogViewerProps) {
  const [level, setLevel] = useState<LogLevel | 'all'>('all');
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lines.filter((line) => {
      if (level !== 'all' && line.level !== level) return false;
      if (q && !line.message.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lines, level, query]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered, autoScroll]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {LEVELS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setLevel(item)}
            className={`min-h-[44px] rounded-full border px-3 text-xs font-medium capitalize transition-colors ${
              level === item
                ? 'border-cherry-500/40 bg-cherry-500/15 text-cherry-300'
                : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
            }`}
          >
            {item}
          </button>
        ))}
        <label className="ml-auto flex min-h-[44px] items-center gap-2 text-xs text-ink-mut">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="h-4 w-4 accent-cherry-500"
          />
          Auto-scroll
        </label>
      </div>

      <div className="relative">
        <Search
          size={16}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-mut"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search log lines"
          className="min-h-[44px] w-full rounded-xl border border-surface-600 bg-surface-800 py-2 pl-10 pr-3 text-sm text-ink placeholder:text-ink-mut/70 focus:outline-none focus:ring-2 focus:ring-cherry-500"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {onCopy && (
          <Button size="sm" variant="secondary" leftIcon={<Copy size={16} />} onClick={onCopy}>
            Copy logs
          </Button>
        )}
        {onDownload && (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Download size={16} />}
            isLoading={downloading}
            onClick={onDownload}
          >
            Download .log
          </Button>
        )}
      </div>

      {error ? (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-3 text-sm text-red-300">
          {error}
        </p>
      ) : (
        <div
          ref={scrollerRef}
          className="max-h-72 overflow-auto rounded-xl border border-hairline bg-black/60 p-3 font-mono text-[11px] leading-relaxed"
        >
          {loading && lines.length === 0 ? (
            <p className="text-ink-mut">Loading log lines…</p>
          ) : filtered.length === 0 ? (
            <p className="text-ink-mut">{lines.length === 0 ? emptyMessage : 'No log lines match this filter.'}</p>
          ) : (
            filtered.map((line) => (
              <div key={line.id} className="flex gap-2 whitespace-pre-wrap break-words">
                <span className="shrink-0 text-ink-mut">
                  {new Date(line.createdAt).toLocaleTimeString()}
                </span>
                <span
                  className={
                    line.level === 'error'
                      ? 'text-red-400'
                      : line.level === 'warn'
                        ? 'text-amber-400'
                        : 'text-ink-mut'
                  }
                >
                  {line.level}
                </span>
                <span className="text-ink">{line.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
