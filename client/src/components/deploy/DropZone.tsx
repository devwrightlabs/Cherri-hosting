import { useState, useRef, useCallback, useEffect, DragEvent } from 'react';
import PreUploadReviewCard from './PreUploadReviewCard';
import {
  analyzePreUploadFiles,
  excludeSecretFiles,
  secretExclusionToast,
  SAMPLE_PREUPLOAD_BUNDLES,
  type PreUploadFileInput,
  type PreUploadReview,
} from '../../lib/preUploadReview';
import { useToast } from '../ui/Toast';

interface FileEntry {
  file: File;
  path: string;
}

export interface DropZoneProps {
  onFilesAccepted: (files: File[], paths: string[]) => void;
}

const TIERS = [
  { key: 'FREE', label: 'Free', storageBytes: 500 * 1024 * 1024, color: 'text-ink-mut', bar: 'bg-ink-mut' },
  { key: 'TIER1', label: 'Builder', storageBytes: 2 * 1024 * 1024 * 1024, color: 'text-ink', bar: 'bg-cherry-400/60' },
  { key: 'TIER2', label: 'Pro', storageBytes: 10 * 1024 * 1024 * 1024, color: 'text-cherry-400', bar: 'bg-cherry-400' },
  { key: 'TIER3', label: 'Business', storageBytes: 50 * 1024 * 1024 * 1024, color: 'text-cherry-400', bar: 'bg-cherry-400' },
  { key: 'TIER4', label: 'Scale', storageBytes: 100 * 1024 * 1024 * 1024, color: 'text-live', bar: 'bg-live' },
] as const;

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
  depth = 0,
): Promise<FileEntry[]> {
  const reader = entry.createReader();
  const entries = await readAllEntries(reader);

  for (const child of entries) {
    const childPath = basePath ? `${basePath}/${child.name}` : child.name;

    // Avoid walking deep node_modules / .git trees, but record a representative entry so Pre-Upload Review reports it
    if (child.isDirectory && (child.name === 'node_modules' || child.name === '.git')) {
      result.push({ file: new File([], child.name), path: `${childPath}/index` });
      continue;
    }

    if (child.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (child as FileSystemFileEntry).file(resolve, reject),
      );
      result.push({ file, path: childPath });
    } else if (child.isDirectory && depth < 12) {
      await traverseDirectory(child as FileSystemDirectoryEntry, childPath, result, depth + 1);
    }
  }
  return result;
}

function UploadIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 16V4M7 9l5-5 5 5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function CapacityPanel({ totalBytes }: { totalBytes: number }) {
  if (totalBytes <= 0) return null;
  return (
    <div className="rounded-xl border border-hairline bg-surface-800/50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-ink">Storage fit across plans</span>
        <span className="font-mono text-ink-mut">{formatBytes(totalBytes)}</span>
      </div>
      <div className="space-y-1.5">
        {TIERS.map((tier) => {
          const count = appsPerTier(totalBytes, tier.storageBytes);
          const pct = Math.min(100, Math.max(2, (totalBytes / tier.storageBytes) * 100));
          return (
            <div key={tier.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className={tier.color}>{tier.label}</span>
                <span className="font-mono text-ink-mut">
                  {count >= 1000 ? '1,000+ deploys' : `${count.toLocaleString()} deploys`}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-700 overflow-hidden">
                <div className={`h-full rounded-full ${tier.bar}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function DropZone({ onFilesAccepted }: DropZoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [review, setReview] = useState<PreUploadReview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [sampleBundleIdx, setSampleBundleIdx] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [folderName, setFolderName] = useState('');
  // Sample bundle preview keeps its own mutable file list so the 1-tap secret
  // exclusion can strip files in place, just like a real selection.
  const [sampleFiles, setSampleFiles] = useState<PreUploadFileInput[] | null>(null);
  const [excludedNotice, setExcludedNotice] = useState('');
  const [sampleExcludedNotice, setSampleExcludedNotice] = useState('');
  const { success } = useToast();

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
    }
  }, []);

  const stageForReview = useCallback((newEntries: FileEntry[], name = '') => {
    if (newEntries.length === 0) {
      setError('No deployable files found. Make sure the folder contains web files.');
      return;
    }
    const computed = analyzePreUploadFiles(
      newEntries.map((e) => ({ path: e.path, size: e.file.size })),
    );
    setSampleBundleIdx(null);
    setEntries(newEntries);
    setReview(computed);
    setConfirmed(false);
    setFolderName(name);
    setError('');
    setExcludedNotice('');
  }, []);

  const confirmUploadSelection = useCallback(() => {
    if (!review) return;
    const includedSet = new Set(review.includedPaths);
    const cleanEntries = entries.filter((e) => includedSet.has(e.path));
    if (cleanEntries.length === 0) {
      setError('All selected files were skipped. Choose a folder with web assets.');
      return;
    }
    setConfirmed(true);
    onFilesAccepted(
      cleanEntries.map((e) => e.file),
      cleanEntries.map((e) => e.path),
    );
  }, [entries, onFilesAccepted, review]);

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

      if (!hasDirectory && items.length === 1) {
        const f = e.dataTransfer.files[0];
        if (!f) return;
        stageForReview([{ file: f, path: f.name }], f.name);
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

        stageForReview(collected, rootName || firstEntry?.name || '');
      } catch {
        setError('Could not read the dropped folder. Try "Select folder" below instead.');
      } finally {
        setIsProcessing(false);
      }
    },
    [stageForReview],
  );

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

      const cleanPath = parts.length > 1 ? parts.slice(1).join('/') : file.name;
      if (!cleanPath) continue;
      result.push({ file, path: cleanPath });
    }

    stageForReview(result, rootName);
    e.target.value = '';
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;
    stageForReview(
      fileList.map((f) => ({ file: f, path: f.name })),
      fileList[0].name,
    );
    e.target.value = '';
  };

  // 1-tap "Exclude secret files & continue" — real selected files.
  const excludeSecretsFromSelection = useCallback(() => {
    const { kept, excluded } = excludeSecretFiles(entries);
    if (excluded.length === 0) return;
    const computed = analyzePreUploadFiles(
      kept.map((e) => ({ path: e.path, size: e.file.size })),
    );
    setEntries(kept);
    setReview(computed);
    const message = secretExclusionToast(excluded.length, computed.readyToDeploy);
    setExcludedNotice(message);
    success(message);
  }, [entries, success]);

  // 1-tap "Exclude secret files & continue" — interactive sample bundle preview.
  const excludeSecretsFromSample = useCallback(() => {
    if (!sampleFiles) return;
    const { kept, excluded } = excludeSecretFiles(sampleFiles);
    if (excluded.length === 0) return;
    const computed = analyzePreUploadFiles(kept);
    setSampleFiles(kept);
    const message = secretExclusionToast(excluded.length, computed.readyToDeploy);
    setSampleExcludedNotice(message);
    success(message);
  }, [sampleFiles, success]);

  const reset = () => {
    setEntries([]);
    setReview(null);
    setConfirmed(false);
    setSampleBundleIdx(null);
    setFolderName('');
    setError('');
    setScanCount(0);
    setExcludedNotice('');
    onFilesAccepted([], []);
  };

  const totalBytes = review?.totalBytes ?? 0;
  const isSelected = entries.length > 0 && review !== null;
  const sampleBundle =
    sampleBundleIdx !== null ? SAMPLE_PREUPLOAD_BUNDLES[sampleBundleIdx] : null;
  const sampleReview = sampleBundle
    ? analyzePreUploadFiles(sampleFiles ?? sampleBundle.files)
    : null;

  return (
    <div className="space-y-3">
      <input ref={folderInputRef} type="file" multiple className="hidden" onChange={handleFolderInputChange} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".zip,.html,.htm,.css,.js,.mjs,.cjs,.jsx,.ts,.tsx,.json,.png,.jpg,.jpeg,.gif,.svg,.ico,.webp,.avif,.woff,.woff2,.ttf,.otf,.txt,.md,.xml,.webmanifest"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {!isSelected && (
        <div className="space-y-3">
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={(e) => void handleDrop(e)}
            className={`flex flex-col items-center justify-center gap-4 border-2 border-dashed rounded-2xl px-5 py-14 text-center transition-all duration-200 ${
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
                    {isDragging ? 'Drop to review' : 'Drag your project here'}
                  </p>
                  <p className="text-ink-mut text-xs mt-1.5">
                    Folder or ZIP · reviewed locally before upload · .env &amp; node_modules auto-skipped
                  </p>
                </div>
                <div className="flex flex-row gap-2 pt-1 w-full max-w-[280px]">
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
                <button
                  type="button"
                  onClick={() => {
                    const next =
                      sampleBundleIdx === null
                        ? 0
                        : (sampleBundleIdx + 1) % SAMPLE_PREUPLOAD_BUNDLES.length;
                    setSampleBundleIdx(next);
                    setSampleFiles(SAMPLE_PREUPLOAD_BUNDLES[next].files.map((f) => ({ ...f })));
                    setSampleExcludedNotice('');
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center px-3 text-xs font-medium text-[#0FB5AE] underline underline-offset-4 hover:text-[#0FB5AE]/80"
                >
                  {sampleBundle ? 'Switch sample bundle preview' : 'Inspect sample bundle'}
                </button>
              </>
            )}
          </div>

          {sampleBundle && sampleReview && (
            <div className="space-y-2">
              <PreUploadReviewCard
                review={sampleReview}
                bundleName={`Sample: ${sampleBundle.label}`}
                isPreviewOnly
                onExcludeSecrets={excludeSecretsFromSample}
                excludedNotice={sampleExcludedNotice}
              />
              <button
                type="button"
                onClick={() => setSampleBundleIdx(null)}
                className="w-full min-h-[44px] rounded-xl border border-hairline bg-surface-800 text-xs font-medium text-ink-mut hover:text-ink"
              >
                Close sample preview
              </button>
            </div>
          )}
        </div>
      )}

      {isSelected && review && !confirmed && (
        <PreUploadReviewCard
          review={review}
          bundleName={folderName || 'Selected files'}
          onConfirmDeploy={confirmUploadSelection}
          onChooseDifferent={reset}
          onExcludeSecrets={excludeSecretsFromSelection}
          excludedNotice={excludedNotice}
        />
      )}

      {isSelected && review && confirmed && (
        <div className="space-y-2">
          <div className="rounded-xl border border-[#0FB5AE]/30 bg-surface-800/50 overflow-hidden">
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-hairline">
              <span className="text-[#0FB5AE] shrink-0">
                <FolderIcon />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-ink text-sm font-medium truncate">
                  {folderName || 'Selected files'}
                </p>
                <p className="text-ink-mut text-[12px] font-mono">
                  {review.includedCount.toLocaleString()} file{review.includedCount !== 1 ? 's' : ''} ·{' '}
                  {formatBytes(totalBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={reset}
                className="min-h-[44px] text-ink-mut hover:text-ink text-xs font-medium shrink-0 px-3 rounded-lg hover:bg-surface-700 transition-colors"
              >
                Choose different files
              </button>
            </div>
            <div className="px-3 py-2 space-y-0.5 font-mono text-[12px] text-ink-mut max-h-28 overflow-y-auto">
              {review.includedPaths.slice(0, 10).map((p) => (
                <div key={p} className="truncate">
                  {p}
                </div>
              ))}
              {review.includedPaths.length > 10 && (
                <div className="text-ink-mut/70">
                  …and {(review.includedPaths.length - 10).toLocaleString()} more files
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
