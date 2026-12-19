import { useState, useRef, useCallback, useEffect, DragEvent } from 'react';

// ─── Types ───────────────────────────────────────────────────────────────────

interface FileEntry {
  file: File;
  path: string;
}

export interface DropZoneProps {
  onFilesAccepted: (files: File[], paths: string[]) => void;
}

// ─── Tier definitions (mirrors server constants) ──────────────────────────────

const TIERS = [
  { key: 'FREE', label: 'Free', storageBytes: 500 * 1024 * 1024, color: 'text-ink-mut', bar: 'bg-ink-mut' },
  { key: 'TIER1', label: 'Builder', storageBytes: 2 * 1024 * 1024 * 1024, color: 'text-ink', bar: 'bg-cherry-400/60' },
  { key: 'TIER2', label: 'Pro', storageBytes: 10 * 1024 * 1024 * 1024, color: 'text-cherry-400', bar: 'bg-cherry-400' },
  { key: 'TIER3', label: 'Business', storageBytes: 50 * 1024 * 1024 * 1024, color: 'text-cherry-400', bar: 'bg-cherry-400' },
  { key: 'TIER4', label: 'Scale', storageBytes: 100 * 1024 * 1024 * 1024, color: 'text-live', bar: 'bg-live' },
] as const;

// ─── Helpers ─────────────────────────────────────────────────────────────────

const IGNORED_NAMES = new Set(['node_modules', '.git', '__MACOSX', '.DS_Store', 'Thumbs.db', '.env']);

function shouldIgnore(name: string): boolean {
  return IGNORED_NAMES.has(name);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function appsPerTier(appBytes: number, tierBytes: number): number {
  if (appBytes <= 0) return 0;
  return Math.floor(tierBytes / appBytes);
}

async function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  let batch: FileSystemEntry[];
  do {
    batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    all.push(...batch);
  } while (batch.length > 0);
  return all;
}

async function traverseDirectory(
  entry: FileSystemDirectoryEntry,
  basePath = '',
  result: FileEntry[] = [],
): Promise<FileEntry[]> {
  const reader = entry.createReader();
  const entries = await readAllEntries(reader);

  for (const child of entries) {
    if (shouldIgnore(child.name)) continue;
    const childPath = basePath ? `${basePath}/${child.name}` : child.name;

    if (child.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (child as FileSystemFileEntry).file(resolve, reject),
      );
      result.push({ file, path: childPath });
    } else if (child.isDirectory) {
      await traverseDirectory(child as FileSystemDirectoryEntry, childPath, result);
    }
  }
  return result;
}

// ─── Icons ───────────────────────────────────────────────────────────────────

function UploadIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

// ─── Sub-component: Capacity Calculator ──────────────────────────────────────

function CapacityPanel({ totalBytes }: { totalBytes: number }) {
  if (totalBytes <= 0) return null;

  const maxApps = appsPerTier(totalBytes, TIERS[TIERS.length - 1].storageBytes);

  return (
    <div className="rounded-xl border border-hairline bg-surface-900 overflow-hidden">
      <div className="px-3 py-2.5 border-b border-hairline flex items-center gap-2">
        <span className="text-ink-mut">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3v18h18" />
            <rect x="7" y="11" width="3" height="6" />
            <rect x="13" y="7" width="3" height="10" />
          </svg>
        </span>
        <span className="text-ink-mut text-[11px] font-medium">Apps this size per plan</span>
        <span className="text-ink-mut text-[11px] font-mono ml-auto">{formatBytes(totalBytes)}/app</span>
      </div>

      <div className="divide-y divide-hairline">
        {TIERS.map((tier) => {
          const count = appsPerTier(totalBytes, tier.storageBytes);
          const pct = maxApps > 0 ? Math.min((count / maxApps) * 100, 100) : 0;
          const tooBig = count === 0;

          return (
            <div key={tier.key} className={`flex items-center gap-2.5 px-3 py-2 ${tooBig ? 'opacity-40' : ''}`}>
              {/* Tier label + storage */}
              <div className="w-14 shrink-0 leading-tight">
                <div className={`text-xs font-semibold ${tier.color}`}>{tier.label}</div>
                <div className="text-[10px] text-ink-mut font-mono">{formatBytes(tier.storageBytes)}</div>
              </div>

              {/* Bar */}
              <div className="flex-1 min-w-0">
                <div className="h-1.5 rounded-full bg-surface-800 overflow-hidden">
                  {!tooBig && (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${tier.bar}`}
                      style={{ width: `${pct}%` }}
                    />
                  )}
                </div>
              </div>

              {/* Count */}
              <div className="shrink-0 text-right min-w-[44px]">
                {tooBig ? (
                  <span className="text-[10px] text-red-400">too large</span>
                ) : (
                  <span className={`text-sm font-bold font-mono ${tier.color}`}>
                    ×{count.toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function DropZone({ onFilesAccepted }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [error, setError] = useState('');
  const [folderName, setFolderName] = useState('');

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
    }
  }, []);

  const commit = useCallback(
    (newEntries: FileEntry[], name = '') => {
      if (newEntries.length === 0) {
        setError('No deployable files found. Make sure the folder contains web files.');
        return;
      }
      setEntries(newEntries);
      setFolderName(name);
      setError('');
      onFilesAccepted(
        newEntries.map((e) => e.file),
        newEntries.map((e) => e.path),
      );
    },
    [onFilesAccepted],
  );

  // ── Drag & drop ──────────────────────────────────────────────────────────

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = useCallback(
    async (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      setError('');

      const items = Array.from(e.dataTransfer.items);
      const firstEntry = items[0]?.webkitGetAsEntry?.();
      const hasDirectory = items.some((item) => item.webkitGetAsEntry?.()?.isDirectory);

      // Single file (ZIP or plain) — no traversal needed.
      if (!hasDirectory && items.length === 1) {
        const f = e.dataTransfer.files[0];
        if (!f) return;
        commit([{ file: f, path: f.name }], f.name);
        return;
      }

      setIsProcessing(true);
      setScanCount(0);
      try {
        const collected: FileEntry[] = [];
        let rootName = '';

        for (const item of items) {
          const entry = item.webkitGetAsEntry?.();
          if (!entry) continue;
          if (shouldIgnore(entry.name)) continue;

          if (entry.isDirectory) {
            rootName = rootName || entry.name;
            const before = collected.length;
            await traverseDirectory(entry as FileSystemDirectoryEntry, '', collected);
            const added = collected.length - before;
            setScanCount((c) => c + added);
          } else if (entry.isFile) {
            const file = await new Promise<File>((resolve, reject) =>
              (entry as FileSystemFileEntry).file(resolve, reject),
            );
            collected.push({ file, path: entry.name });
            setScanCount((c) => c + 1);
          }
        }

        commit(collected, rootName || firstEntry?.name || '');
      } catch {
        setError('Could not read the dropped folder. Try "Select folder" below instead.');
      } finally {
        setIsProcessing(false);
      }
    },
    [commit],
  );

  // ── Folder browse (webkitdirectory) ──────────────────────────────────────

  const handleFolderInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;

    const result: FileEntry[] = [];
    let rootName = '';

    for (const file of fileList) {
      const relativePath =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? file.name;
      const parts = relativePath.split('/');
      if (!rootName) rootName = parts[0];
      if (parts.some((p) => shouldIgnore(p))) continue;

      const cleanPath = parts.length > 1 ? parts.slice(1).join('/') : file.name;
      if (!cleanPath) continue;
      result.push({ file, path: cleanPath });
    }

    commit(result, rootName);
    e.target.value = '';
  };

  // ── ZIP / file browse ────────────────────────────────────────────────────

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;
    commit(fileList.map((f) => ({ file: f, path: f.name })), fileList[0].name);
    e.target.value = '';
  };

  const reset = () => {
    setEntries([]);
    setFolderName('');
    setError('');
    setScanCount(0);
    onFilesAccepted([], []);
  };

  const totalBytes = entries.reduce((acc, e) => acc + e.file.size, 0);
  const isSelected = entries.length > 0;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-3">
      {/* Hidden inputs */}
      <input ref={folderInputRef} type="file" multiple className="hidden" onChange={handleFolderInputChange} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".zip,.html,.htm,.css,.js,.mjs,.cjs,.jsx,.ts,.tsx,.json,.png,.jpg,.jpeg,.gif,.svg,.ico,.webp,.avif,.woff,.woff2,.ttf,.otf,.txt,.md,.xml,.webmanifest"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Drop target — shown until files are selected */}
      {!isSelected && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={(e) => void handleDrop(e)}
          className={`flex flex-col items-center justify-center gap-4 border-2 border-dashed rounded-2xl px-5 py-16 text-center transition-all duration-200 ${
            isDragging
              ? 'border-cherry-400 bg-cherry-400/10 scale-[1.01] shadow-[0_0_40px_-12px] shadow-cherry-400/40'
              : 'border-surface-600 bg-surface-800/40 hover:border-cherry-400/50 hover:bg-surface-800/70'
          }`}
        >
          {isProcessing ? (
            <>
              <span className="flex items-center justify-center w-16 h-16 rounded-2xl border border-cherry-400/40 bg-cherry-400/10 text-cherry-400 animate-pulse">
                <UploadIcon />
              </span>
              <p className="text-ink text-sm font-medium">Reading folder…</p>
              <p className="text-ink-mut text-xs">
                {scanCount > 0
                  ? `${scanCount.toLocaleString()} files scanned`
                  : 'Scanning directory tree…'}
              </p>
            </>
          ) : (
            <>
              <span
                className={`flex items-center justify-center w-16 h-16 rounded-2xl border transition-all ${
                  isDragging
                    ? 'border-cherry-400/40 bg-cherry-400/10 text-cherry-400 scale-110'
                    : 'border-hairline bg-surface-800 text-cherry-400/80'
                }`}
              >
                <UploadIcon />
              </span>
              <div>
                <p className="text-ink font-semibold text-lg font-display">
                  {isDragging ? 'Drop to deploy' : 'Drag your project here'}
                </p>
                <p className="text-ink-mut text-xs mt-1.5">
                  Folder or ZIP · we build and host it on Cloudflare Edge · node_modules ignored
                </p>
              </div>
              <div className="flex flex-row gap-2 pt-1 w-full max-w-[260px]">
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[48px] px-3 text-sm font-semibold rounded-xl bg-cherry-400 hover:bg-cherry-500 text-surface-950 transition-colors"
                >
                  <FolderIcon /> Select folder
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[48px] px-3 text-sm font-medium rounded-xl border border-hairline bg-surface-800 hover:bg-surface-700 text-ink transition-colors"
                >
                  ZIP or files
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Selected state — summary + capacity calculator */}
      {isSelected && (
        <div className="space-y-2">
          <div className="rounded-xl border border-hairline bg-surface-800/50 overflow-hidden">
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-hairline">
              <span className="text-cherry-400 shrink-0">
                <FolderIcon />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-ink text-sm font-medium truncate">
                  {folderName || 'Selected files'}
                </p>
                <p className="text-ink-mut text-[11px] font-mono">
                  {entries.length.toLocaleString()} file{entries.length !== 1 ? 's' : ''} ·{' '}
                  {formatBytes(totalBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={reset}
                className="text-ink-mut hover:text-ink text-xs font-medium shrink-0 px-3 py-2 -mr-1 rounded-lg hover:bg-surface-700 transition-colors"
              >
                Clear
              </button>
            </div>
            {/* Path preview */}
            <div className="px-3 py-2 space-y-0.5 font-mono text-[11px] text-ink-mut max-h-28 overflow-y-auto">
              {entries.slice(0, 10).map((e) => (
                <div key={e.path} className="truncate">
                  {e.path}
                </div>
              ))}
              {entries.length > 10 && (
                <div className="text-ink-mut/70">
                  …and {(entries.length - 10).toLocaleString()} more files
                </div>
              )}
            </div>
          </div>

          <CapacityPanel totalBytes={totalBytes} />
        </div>
      )}

      {error && <p className="text-red-400 text-xs px-1">{error}</p>}
    </div>
  );
}
