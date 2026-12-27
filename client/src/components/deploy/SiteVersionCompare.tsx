import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Download, GitCompare, XCircle } from 'lucide-react';
import {
  SAMPLE_NEXT_VERSION,
  SAMPLE_PREVIOUS_VERSION,
  VERSION_TEXT_FILE,
  compareSiteVersions,
  versionCompareReportText,
  type VersionCompareReport,
  type VersionFile,
  type VersionFileChange,
} from '../../lib/siteVersionCompare';
import {
  bundlePathForEntry,
  entriesFromDrop,
  normalizeBundlePath,
  type PickedBundleEntry,
} from '../../lib/missingAssetMap';
import { isZipFileName, readZipBundle, zipArchiveTooLarge } from '../../lib/zipBundle';

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
type Side = 'previous' | 'next';

interface LoadedVersion {
  label: string;
  files: VersionFile[];
}

async function readVersion(list: PickedBundleEntry[]): Promise<{ files: VersionFile[]; label: string }> {
  const files: VersionFile[] = [];
  let zipCount = 0;
  for (const entry of list) {
    if (isZipFileName(entry.file.name)) {
      zipCount += 1;
      if (zipArchiveTooLarge(entry.file.size)) throw new Error('ZIP archive is larger than 20 MB');
      const zipped = await readZipBundle(await entry.file.arrayBuffer(), MAX_TEXT_BYTES, VERSION_TEXT_FILE);
      for (const z of zipped) files.push({ path: normalizeBundlePath(z.path), size: z.size, content: z.text });
      continue;
    }
    const path = bundlePathForEntry(entry);
    if (VERSION_TEXT_FILE.test(path) && entry.file.size <= MAX_TEXT_BYTES) {
      files.push({ path, size: entry.file.size, content: await entry.file.text() });
    } else {
      files.push({ path, size: entry.file.size });
    }
  }
  const first = list[0];
  const folder = first ? bundlePathForEntry(first).split('/')[0] : '';
  const label =
    zipCount > 0 && list.length === zipCount
      ? list.map((e) => e.file.name).join(', ')
      : list.length === 1
        ? first.file.name
        : folder && bundlePathForEntry(first).includes('/')
          ? folder + '/ (' + files.length + ' files)'
          : files.length + ' files';
  return { files, label };
}

function ChangeList({ title, items, tone }: { title: string; items: VersionFileChange[]; tone: string }) {
  if (items.length === 0) return null;
  return (
    <details className="rounded-xl border border-hairline bg-[#0F1117] p-3">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-ink">
        <span className={tone}>{title}</span>
        <span className="ml-1 text-ink-mut">({items.length})</span>
      </summary>
      <ul className="mt-1 space-y-1">
        {items.slice(0, 50).map((c) => (
          <li key={c.kind + c.path} className="break-all font-mono text-xs leading-relaxed text-ink-mut">
            {c.path}
            {c.secret ? ' (secret file)' : ''}
          </li>
        ))}
        {items.length > 50 && <li className="text-xs text-ink-mut">… and {items.length - 50} more (download the report for all)</li>}
      </ul>
    </details>
  );
}

/**
 * Compare Two Versions.
 * Leads with the problem: an update can quietly drop a page, remove
 * validation-key.txt, break a link, or lose social preview tags.
 */
export default function SiteVersionCompare() {
  const [previous, setPrevious] = useState<LoadedVersion | null>(null);
  const [next, setNext] = useState<LoadedVersion | null>(null);
  const [report, setReport] = useState<VersionCompareReport | null>(null);
  const [loading, setLoading] = useState<Side | null>(null);
  const [error, setError] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [snippetCopied, setSnippetCopied] = useState('');
  const prevFilesRef = useRef<HTMLInputElement>(null);
  const prevFolderRef = useRef<HTMLInputElement>(null);
  const nextFilesRef = useRef<HTMLInputElement>(null);
  const nextFolderRef = useRef<HTMLInputElement>(null);

  function recompute(p: LoadedVersion | null, n: LoadedVersion | null) {
    setCopyState('idle');
    setSnippetCopied('');
    if (!p && !n) {
      setReport(null);
      return;
    }
    setReport(compareSiteVersions(p?.files ?? [], n?.files ?? []));
  }

  async function load(side: Side, list: PickedBundleEntry[]) {
    if (list.length === 0) return;
    setLoading(side);
    setError('');
    try {
      const loaded = await readVersion(list);
      if (loaded.files.length === 0) throw new Error('empty');
      if (side === 'previous') {
        setPrevious(loaded);
        recompute(loaded, next);
      } else {
        setNext(loaded);
        recompute(previous, loaded);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      const which = side === 'previous' ? 'previous version' : 'new version';
      setError(
        message === 'ZIP archive is larger than 20 MB'
          ? 'That ZIP is larger than 20 MB, so the ' + which + ' was not opened. Choose a smaller archive or pick the folder instead.'
          : message === 'empty'
            ? 'No site files were found in the ' + which + '. Choose the folder or ZIP that holds your site.'
            : 'Could not read the ' + which + '. If it is a ZIP, re-export it without a password, or choose the folder instead.',
      );
    } finally {
      setLoading(null);
    }
  }

  async function onDrop(side: Side, e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    try {
      const entries = await entriesFromDrop(e.dataTransfer);
      if (entries.length === 0) {
        setError('Nothing was dropped. Drop a site folder, files, or a ZIP.');
        return;
      }
      await load(side, entries);
    } catch {
      setError('Could not read what was dropped. Use the buttons to choose the folder instead.');
    }
  }

  function loadSample() {
    const p = { label: 'Sample previous version', files: SAMPLE_PREVIOUS_VERSION };
    const n = { label: 'Sample new version', files: SAMPLE_NEXT_VERSION };
    setPrevious(p);
    setNext(n);
    setError('');
    recompute(p, n);
  }

  function clearAll() {
    setPrevious(null);
    setNext(null);
    setReport(null);
    setError('');
    setCopyState('idle');
    setSnippetCopied('');
  }

  function reportText(): string {
    if (!report) return '';
    return versionCompareReportText(report, { previous: previous?.label ?? '', next: next?.label ?? '' });
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function downloadReport() {
    try {
      const blob = new Blob([reportText()], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cherri-version-compare.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setCopyState('failed');
    }
  }

  const btn =
    'inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors';

  function sideCard(side: Side) {
    const loaded = side === 'previous' ? previous : next;
    const filesRef = side === 'previous' ? prevFilesRef : nextFilesRef;
    const folderRef = side === 'previous' ? prevFolderRef : nextFolderRef;
    const title = side === 'previous' ? 'Previous version' : 'New version';
    return (
      <div
        className="min-w-0 space-y-2 rounded-2xl border border-hairline bg-surface-800/40 p-3"
        data-testid={'version-compare-' + side}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => void onDrop(side, e)}
      >
        <p className="text-xs font-semibold text-ink">{title}</p>
        <p className="break-words text-xs leading-relaxed text-ink-mut" data-testid={'version-compare-' + side + '-label'}>
          {loading === side ? 'Reading files…' : loaded ? loaded.label + ' · ' + loaded.files.length + ' files' : 'Not chosen yet'}
        </p>
        <div className="grid grid-cols-1 gap-2">
          <button type="button" className={btn} onClick={() => folderRef.current?.click()} disabled={loading !== null}>
            {loaded ? 'Replace folder' : 'Choose folder'}
          </button>
          <button type="button" className={btn} onClick={() => filesRef.current?.click()} disabled={loading !== null}>
            {loaded ? 'Replace files or ZIP' : 'Choose files or ZIP'}
          </button>
        </div>
        <input
          ref={folderRef}
          type="file"
          multiple
          // @ts-expect-error non-standard directory picker attribute
          webkitdirectory=""
          directory=""
          className="hidden"
          aria-label={'Choose the ' + title.toLowerCase() + ' folder'}
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []).map((file) => ({ file }));
            e.target.value = '';
            void load(side, list);
          }}
        />
        <input
          ref={filesRef}
          type="file"
          multiple
          className="hidden"
          aria-label={'Choose the ' + title.toLowerCase() + ' files or ZIP'}
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []).map((file) => ({ file }));
            e.target.value = '';
            void load(side, list);
          }}
        />
      </div>
    );
  }

  const statusTone =
    report?.status === 'regression'
      ? 'border-amber-500/40 bg-amber-500/10'
      : report?.status === 'changed' || report?.status === 'identical'
        ? 'border-[#0FB5AE]/30 bg-[#0FB5AE]/10'
        : 'border-hairline bg-[#0F1117]';

  return (
    <section
      aria-labelledby="version-compare-heading"
      className="rounded-3xl border border-[#0FB5AE]/25 bg-surface-900/90 p-5 space-y-4"
      data-testid="version-compare"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">Before you publish an update</p>
        <h2 id="version-compare-heading" className="font-display text-lg font-bold text-ink">
          Compare Two Versions
        </h2>
        <p className="text-xs leading-relaxed text-ink-mut">
          An updated site can quietly drop a page, remove validation-key.txt, break a link that worked before, or lose the
          social preview tags that give shared links a title and image. Compare your previous version with the new one to
          catch what changed before you publish. Files stay in your browser.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {sideCard('previous')}
        {sideCard('next')}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={loadSample}
          className="inline-flex min-h-[44px] items-center text-xs font-medium text-[#0FB5AE] underline underline-offset-4"
        >
          Try a sample comparison
        </button>
        {(previous || next) && (
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex min-h-[44px] items-center rounded-xl px-3 text-xs font-medium text-ink-mut underline underline-offset-4 hover:text-ink"
          >
            Clear comparison
          </button>
        )}
      </div>

      {loading && (
        <p className="text-xs text-ink-mut" role="status" data-version-compare-state="loading">
          Reading the {loading === 'previous' ? 'previous' : 'new'} version…
        </p>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3" role="alert" data-version-compare-state="error">
          <p className="text-xs leading-relaxed text-ink">{error}</p>
        </div>
      )}

      {!report && !loading && !error && (
        <div className="rounded-xl border border-hairline bg-[#0F1117] p-3" data-version-compare-state="empty">
          <p className="text-xs leading-relaxed text-ink-mut">
            Choose the previous version and the new version to see what changed and whether anything broke.
          </p>
        </div>
      )}

      {report && (
        <div className="space-y-3" aria-live="polite" data-version-compare-state={report.status}>
          <div className={'rounded-xl border p-3 ' + statusTone}>
            <div className="flex items-start gap-2">
              {report.status === 'regression' ? (
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
              ) : report.status === 'empty' ? (
                <GitCompare size={18} className="mt-0.5 shrink-0 text-ink-mut" aria-hidden="true" />
              ) : (
                <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{report.headline}</p>
                <p className="mt-1 break-words text-xs leading-relaxed text-ink-mut">{report.summary}</p>
              </div>
            </div>
          </div>

          {report.regressions.length > 0 && (
            <ul className="space-y-2" aria-label="Problems in the new version">
              {report.regressions.map((r) => (
                <li key={r.id} className="rounded-xl border border-hairline bg-[#0F1117] p-3" data-regression={r.id}>
                  <div className="flex items-start gap-2">
                    {r.severity === 'blocker' ? (
                      <XCircle size={16} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs font-semibold text-ink">
                        <span className={r.severity === 'blocker' ? 'text-red-400' : 'text-amber-400'}>
                          {r.severity === 'blocker' ? 'Blocker: ' : 'Warning: '}
                        </span>
                        {r.title}
                      </p>
                      <p className="break-words text-xs leading-relaxed text-ink-mut">{r.detail}</p>
                      <p className="break-words text-xs leading-relaxed text-ink">
                        <span className="font-semibold">Next step: </span>
                        {r.fix}
                      </p>
                      {r.snippet && (
                        <>
                          <pre className="whitespace-pre-wrap break-all rounded-lg border border-hairline bg-surface-900 p-2 font-mono text-xs text-ink">
                            {r.snippet}
                          </pre>
                          <button
                            type="button"
                            className={btn}
                            onClick={async () => {
                              const ok = await copyText(r.snippet ?? '');
                              setSnippetCopied(ok ? r.id : 'failed:' + r.id);
                            }}
                          >
                            <Copy size={14} className="mr-1.5" aria-hidden="true" />
                            {snippetCopied === r.id ? 'Copied fix' : snippetCopied === 'failed:' + r.id ? 'Copy failed, select the text' : 'Copy fix'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {report.improvements.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-[#0FB5AE]/30 bg-[#0FB5AE]/5 p-3" aria-label="Improvements">
              {report.improvements.map((i) => (
                <li key={i} className="break-words text-xs leading-relaxed text-ink">
                  {i}
                </li>
              ))}
            </ul>
          )}

          {report.status !== 'empty' && (
            <div className="space-y-2">
              <ChangeList title="Changed files" items={report.changed} tone="text-ink" />
              <ChangeList title="Added files" items={report.added} tone="text-[#0FB5AE]" />
              <ChangeList title="Removed files" items={report.removed} tone="text-amber-400" />
              {report.notes.map((n) => (
                <p key={n} className="break-words text-xs leading-relaxed text-ink-mut">
                  {n}
                </p>
              ))}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className={btn}
                  onClick={async () => setCopyState((await copyText(reportText())) ? 'copied' : 'failed')}
                >
                  <Copy size={14} className="mr-1.5" aria-hidden="true" />
                  Copy report
                </button>
                <button type="button" className={btn} onClick={downloadReport}>
                  <Download size={14} className="mr-1.5" aria-hidden="true" />
                  Download report
                </button>
              </div>
              <p className="text-xs leading-relaxed text-ink-mut" role="status">
                {copyState === 'copied'
                  ? 'Report copied. Paste it into a chat or message to share what changed.'
                  : copyState === 'failed'
                    ? 'Could not copy the report. Use Download report instead.'
                    : 'The report lists file names and problems only, never file contents.'}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
