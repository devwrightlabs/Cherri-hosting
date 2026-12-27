import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSearch } from 'lucide-react';
import {
  SAMPLE_BROKEN_ASSET_BUNDLE,
  buildMissingAssetMap,
  missingAssetFixHint,
  normalizeBundlePath,
  type AssetBundleFile,
  type AssetMapReport,
} from '../../lib/missingAssetMap';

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

  async function readSelection(list: File[]) {
    if (list.length === 0) return;
    setLoading(true);
    setError('');
    try {
      const files: AssetBundleFile[] = [];
      for (const file of list) {
        const path = normalizeBundlePath(
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
        );
        if (TEXT_FILE.test(path) && file.size <= MAX_TEXT_BYTES) {
          files.push({ path, content: await file.text() });
        } else {
          files.push({ path });
        }
      }
      setReport(buildMissingAssetMap(files));
      setSourceName(list.length + ' file' + (list.length === 1 ? '' : 's') + ' checked');
    } catch {
      setError('Could not read those files. Choose the folder again.');
    } finally {
      setLoading(false);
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
          void readSelection(list);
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
          void readSelection(list);
        }}
      />
      <button
        type="button"
        onClick={() => {
          setReport(buildMissingAssetMap(SAMPLE_BROKEN_ASSET_BUNDLE));
          setSourceName('Sample broken bundle');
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
