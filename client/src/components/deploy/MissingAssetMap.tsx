import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch } from 'lucide-react';
import {
  SAMPLE_BROKEN_ASSET_BUNDLE,
  buildMissingAssetMap,
  bundlePathForEntry,
  entriesFromDrop,
  isOversizedTextFile,
  missingAssetFixHint,
  skippedLargeFilesNotice,
  type AssetBundleFile,
  type AssetMapReport,
  type PickedBundleEntry,
} from '../../lib/missingAssetMap';
import { isZipFileName, readZipBundle, zipArchiveTooLarge } from '../../lib/zipBundle';
import { normalizeBundlePath } from '../../lib/missingAssetMap';

const TEXT_FILE = /\.(html?|css)$/i;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/**
 * Missing Asset & Broken Local Link Map.
 * Leads with the problem: sites that deploy fine but show broken images and unstyled pages.
 */
export default function MissingAssetMap() {
  const [report, setReport] = useState<AssetMapReport>(() => buildMissingAssetMap([]));
  const [sourceName, setSourceName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const [skippedNotice, setSkippedNotice] = useState('');
  const [dragging, setDragging] = useState(false);

  async function readSelection(list: PickedBundleEntry[]) {
    if (list.length === 0) return;
    setLoading(true);
    setError('');
    try {
      const files: AssetBundleFile[] = [];
      const skipped: string[] = [];
      const expanded: Array<PickedBundleEntry & { zipText?: string; zipListedOnly?: boolean }> = [];
      let zipCount = 0;
      for (const entry of list) {
        if (!isZipFileName(entry.file.name)) {
          expanded.push(entry);
          continue;
        }
        // A .zip keeps the folder paths that a plain "Check files" pick loses.
        zipCount += 1;
        if (zipArchiveTooLarge(entry.file.size)) {
          throw new Error('ZIP archive is larger than 20 MB');
        }
        const zipped = await readZipBundle(await entry.file.arrayBuffer(), MAX_TEXT_BYTES);
        for (const z of zipped) {
          if (isOversizedTextFile(z.path, z.size)) skipped.push(normalizeBundlePath(z.path));
          expanded.push({
            file: new File([z.text ?? ''], z.path.split('/').pop() || z.path),
            path: z.path,
            zipText: z.text,
            zipListedOnly: typeof z.text !== 'string',
          });
        }
      }
      for (const entry of expanded) {
        const file = entry.file;
        const path = bundlePathForEntry(entry);
        if (entry.zipListedOnly) {
          files.push({ path });
          continue;
        }
        if (typeof entry.zipText === 'string') {
          files.push({ path, content: entry.zipText });
          continue;
        }
        if (isOversizedTextFile(path, file.size)) {
          skipped.push(path);
          files.push({ path });
        } else if (TEXT_FILE.test(path) && file.size <= MAX_TEXT_BYTES) {
          files.push({ path, content: await file.text() });
        } else {
          files.push({ path });
        }
      }
      setReport(buildMissingAssetMap(files));
      setSkippedNotice(skippedLargeFilesNotice(skipped));
      setSourceName(
        zipCount > 0
          ? files.length + ' file' + (files.length === 1 ? '' : 's') + ' checked from ' + zipCount + ' ZIP'
          : list.length + ' file' + (list.length === 1 ? '' : 's') + ' checked',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(
        message === 'ZIP archive is larger than 20 MB'
          ? 'That ZIP is larger than 20 MB, so it was not opened. Check a smaller archive or use Check a folder.'
          : 'Could not read those files. If this is a ZIP, re-export it without a password and try again, or use Check a folder.',
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    try {
      const entries = await entriesFromDrop(e.dataTransfer);
      if (entries.length === 0) {
        setError('Nothing to check was dropped. Drop a site folder or files, or use the buttons above.');
        return;
      }
      await readSelection(entries);
    } catch {
      setError('Could not read what was dropped. Use "Check a folder" instead.');
    }
  }

  return (
    <section
      aria-labelledby="missing-asset-heading"
      className="rounded-3xl border border-[#0FB5AE]/25 bg-surface-900/90 p-5 space-y-4"
      data-testid="missing-asset-map"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">Before you publish</p>
        <h2 id="missing-asset-heading" className="font-display text-lg font-bold text-ink">
          Missing Asset &amp; Broken Link Map
        </h2>
        <p className="text-xs leading-relaxed text-ink-mut">
          A deploy can succeed while your live page shows broken images or no styling, because a path is misspelled,
          renamed, or differs only by capital letters. Check your files here before publishing.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => folderRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          Check a folder
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          Check files
        </button>
      </div>
      <div
        data-testid="missing-asset-dropzone"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          void handleDrop(e);
        }}
        className={`rounded-xl border border-dashed px-3 py-3 text-xs leading-relaxed ${
          dragging ? 'border-[#0FB5AE] bg-[#0FB5AE]/10 text-ink' : 'border-hairline bg-surface-800/40 text-ink-mut'
        }`}
      >
        Or drop a site folder or files here. Dropped folders, and a site .zip chosen with Check files, keep their folder
        paths, so links like css/style.css still match.
      </div>
      <input
        ref={folderRef}
        type="file"
        multiple
        // @ts-expect-error non-standard directory picker attribute
        webkitdirectory=""
        directory=""
        className="hidden"
        aria-label="Choose a site folder to check for missing assets"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = '';
          void readSelection(list.map((file) => ({ file })));
        }}
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        aria-label="Choose site files to check for missing assets"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = '';
          void readSelection(list.map((file) => ({ file })));
        }}
      />
      <button
        type="button"
        onClick={() => {
          setReport(buildMissingAssetMap(SAMPLE_BROKEN_ASSET_BUNDLE));
          setSourceName('Sample broken bundle');
          setSkippedNotice('');
          setError('');
        }}
        className="inline-flex min-h-[44px] items-center text-xs font-medium text-[#0FB5AE] underline underline-offset-4"
      >
        Try a sample broken bundle
      </button>

      {loading && (
        <p className="text-xs text-ink-mut" role="status">
          Reading your files…
        </p>
      )}
      {skippedNotice && (
        <p className="text-xs leading-relaxed text-amber-300" role="status" data-testid="missing-asset-skipped">
          {skippedNotice}
        </p>
      )}
      {error && (
        <p className="text-xs text-red-300" role="alert">
          {error}
        </p>
      )}

      <div className="space-y-2" aria-live="polite">
        {sourceName && <p className="text-xs text-ink-mut">{sourceName}</p>}
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            report.status === 'warn'
              ? 'border-amber-400/40 bg-amber-400/10 text-ink'
              : 'border-hairline bg-surface-800/60 text-ink'
          }`}
        >
          {report.status === 'pass' ? (
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
          ) : report.status === 'warn' ? (
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
          ) : (
            <FileSearch size={16} className="mt-0.5 shrink-0 text-ink-mut" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 leading-relaxed break-words">{report.summary}</span>
        </div>
        {report.findings.length > 0 && (
          <ul className="space-y-1.5">
            {report.findings.slice(0, 25).map((f) => (
              <li
                key={f.from + '|' + f.reference}
                className="rounded-xl border border-hairline bg-surface-800/60 px-3 py-2 text-xs leading-relaxed text-ink break-words"
              >
                <span className="font-semibold text-amber-300">
                  {f.kind === 'case-mismatch' ? 'Letter case mismatch' : 'Missing file'}
                </span>
                {' · '}
                {missingAssetFixHint(f)}
              </li>
            ))}
          </ul>
        )}
        {report.status !== 'empty' && (
          <button
            type="button"
            onClick={() => {
              setReport(buildMissingAssetMap([]));
              setSourceName('');
              setSkippedNotice('');
            }}
            className="inline-flex min-h-[44px] items-center text-xs font-medium text-ink-mut underline underline-offset-4"
          >
            Clear results
          </button>
        )}
      </div>
    </section>
  );
}
