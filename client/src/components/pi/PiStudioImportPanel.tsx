import { useCallback, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import ProgressBar from '../ui/ProgressBar';
import { useToast } from '../ui/Toast';
import { extractApiError, projectsApi, type PiStudioImportResult } from '../../lib/api';
import { pinStaged, previewUrl } from '../../api/deployApi';

interface PiStudioImportPanelProps {
  projectId: string;
  onDeployed?: () => void;
}

export default function PiStudioImportPanel({ projectId, onDeployed }: PiStudioImportPanelProps) {
  const { success, error: toastError } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<PiStudioImportResult | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');

  const importFile = useCallback(
    async (file: File) => {
      setError('');
      setResult(null);
      if (!file.name.toLowerCase().endsWith('.zip')) {
        setError('Drop the .zip export from Pi App Studio.');
        return;
      }
      setUploading(true);
      setProgress(0);
      try {
        const res = await projectsApi.importPiStudio(projectId, file, setProgress);
        setResult(res.data);
        success('Pi App Studio export imported and auto-fixed');
      } catch (err) {
        const message = extractApiError(err, 'Could not import this Pi App Studio ZIP.');
        setError(message);
        toastError(message);
      } finally {
        setUploading(false);
      }
    },
    [projectId, success, toastError],
  );

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files[0];
    if (file) void importFile(file);
  };

  async function deployNow(): Promise<void> {
    if (!result?.stageId) return;
    if (!agreed) {
      setError('Agree to the Acceptable Use Policy before publishing.');
      return;
    }
    setDeploying(true);
    setError('');
    try {
      await pinStaged(result.stageId, { agreed: true, termsVersion: '1.0.0' });
      success('Publishing started — the live link appears once IPFS pin and verification finish.');
      onDeployed?.();
    } catch (err) {
      const message = extractApiError(err, 'Could not publish this import yet.');
      setError(message);
      toastError(message);
    } finally {
      setDeploying(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-ink font-display">Import Pi App Studio ZIP</h2>
          <p className="text-xs text-ink-mut mt-1 leading-relaxed">
            Drop the export from Pi App Studio. Cherri unpacks it safely, repairs Pi Browser
            issues, and shows every patch before you publish.
          </p>
        </div>
        <Badge variant="premium">1-click</Badge>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`rounded-2xl border border-dashed px-4 py-8 text-center transition-colors ${
          dragOver ? 'border-cherry-400 bg-cherry-500/10' : 'border-surface-600 bg-surface-800'
        }`}
      >
        <p className="text-sm text-ink font-medium">Drop a Pi App Studio .zip here</p>
        <p className="text-xs text-ink-mut mt-1">ZIP-slip and oversized archives are rejected.</p>
        <div className="mt-4">
          <Button
            size="sm"
            variant="secondary"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            Choose ZIP
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = '';
          }}
        />
      </div>

      {uploading && (
        <div className="mt-4">
          <ProgressBar value={progress} />
          <p className="text-xs text-ink-mut mt-2">Uploading and inspecting the export… {progress}%</p>
        </div>
      )}

      {error && (
        <p className="mt-3 text-xs text-red-400" role="alert">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-ink mb-2">Auto-fix checklist</h3>
            <ul className="space-y-2">
              {result.summary.checks.map((check) => (
                <li
                  key={check.id}
                  className="rounded-xl border border-hairline bg-surface-800 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">{check.id}</span>
                    <Badge variant={check.passed ? 'success' : 'warning'}>
                      {check.passed ? 'Passed' : 'Needed a fix'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-ink-mut mt-1 leading-relaxed">{check.detail}</p>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-ink mb-2">Patches applied</h3>
            <ul className="space-y-2">
              {result.summary.fixes.map((fix) => (
                <li key={fix.id} className="flex items-start gap-2 text-xs">
                  <span className={fix.applied ? 'text-live' : 'text-ink-mut'}>
                    {fix.applied ? 'Applied' : 'No change'}
                  </span>
                  <span className="text-ink-mut leading-relaxed">{fix.detail}</span>
                </li>
              ))}
            </ul>
          </div>

          {result.previewPath && (
            <a
              href={previewUrl(result.previewPath)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center text-xs text-cherry-400 underline"
            >
              Open sandboxed preview
            </a>
          )}

          <label className="flex items-start gap-2 text-xs text-ink-mut">
            <input
              type="checkbox"
              className="mt-1"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>
              I agree to the Acceptable Use Policy and want to publish this fixed export to IPFS.
            </span>
          </label>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={deploying || !agreed} onClick={() => void deployNow()}>
              {deploying ? 'Publishing…' : 'Deploy now'}
            </Button>
            <Link to={`/deploy?projectId=${projectId}`}>
              <Button size="sm" variant="secondary">
                Open deploy page
              </Button>
            </Link>
          </div>
        </div>
      )}
    </Card>
  );
}
