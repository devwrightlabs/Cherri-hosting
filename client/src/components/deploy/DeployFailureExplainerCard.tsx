import { useState } from 'react';
import { AlertTriangle, Check, Copy, RefreshCw, Upload } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import {
  explainDeployFailure,
  type DeployFailureInput,
} from '../../lib/deployFailureExplainer';

export interface DeployFailureExplainerCardProps {
  /** Failure input (error + raw log). Omit when showing loading/empty/serviceError state. */
  failure?: DeployFailureInput | null;
  /** Loading state while deploy is running: shimmer verdict + 3 lines + Uploading -> Publishing -> Live steps. */
  isLoading?: boolean;
  /** Active step label when loading. */
  activeStep?: 'Uploading' | 'Publishing' | 'Live';
  /** Service-unreachable error state (keeps selected files intact). */
  serviceError?: boolean;
  /** Show empty state when there are no deploys yet. */
  isEmpty?: boolean;
  onRetry?: () => void;
  onUploadFixed?: () => void;
  onUploadSite?: () => void;
  className?: string;
}

const STEPS: Array<'Uploading' | 'Publishing' | 'Live'> = [
  'Uploading',
  'Publishing',
  'Live',
];

export default function DeployFailureExplainerCard({
  failure,
  isLoading = false,
  activeStep = 'Uploading',
  serviceError = false,
  isEmpty = false,
  onRetry,
  onUploadFixed,
  onUploadSite,
  className = '',
}: DeployFailureExplainerCardProps) {
  const [copied, setCopied] = useState(false);

  // Loading state: shimmer verdict + 3 lines + Uploading -> Publishing -> Live
  if (isLoading) {
    const activeIdx = STEPS.indexOf(activeStep);
    return (
      <Card className={`space-y-4 ${className}`} aria-busy="true">
        <div className="flex items-center justify-between gap-2 text-xs font-medium">
          {STEPS.map((step, idx) => (
            <div key={step} className="flex items-center gap-1.5 min-w-0">
              <span
                className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
                  idx <= activeIdx ? 'bg-[#0FB5AE]' : 'bg-surface-700'
                }`}
              />
              <span
                className={
                  idx <= activeIdx ? 'text-[#0FB5AE] font-semibold' : 'text-ink-mut'
                }
              >
                {step}
              </span>
              {idx < STEPS.length - 1 && (
                <span aria-hidden="true" className="text-ink-mut/60 pl-1">
                  →
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="space-y-2.5">
          <div className="h-6 w-3/4 rounded-lg bg-surface-800 animate-pulse" />
          <div className="h-4 w-full rounded-lg bg-surface-800 animate-pulse" />
          <div className="h-4 w-5/6 rounded-lg bg-surface-800 animate-pulse" />
          <div className="h-4 w-2/3 rounded-lg bg-surface-800 animate-pulse" />
        </div>
      </Card>
    );
  }

  // Service-unreachable error state
  if (serviceError) {
    return (
      <Card className={`border-amber-500/30 bg-amber-500/5 space-y-3 ${className}`} role="alert">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <AlertTriangle size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-ink">
              We couldn&apos;t reach the deploy service.
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-mut">
              Your files are still selected and your live site was not changed.
            </p>
          </div>
        </div>
        {onRetry && (
          <Button
            className="w-full min-h-[44px] justify-center"
            onClick={onRetry}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Retry
          </Button>
        )}
      </Card>
    );
  }

  // Empty state
  if (isEmpty || !failure) {
    return (
      <Card className={`text-center space-y-3 py-6 ${className}`}>
        <h3 className="text-sm font-semibold text-ink">No deploys yet</h3>
        <p className="text-xs text-ink-mut leading-relaxed">
          Upload a folder or ZIP and Cherri will explain any build or deploy issue in plain English.
        </p>
        {onUploadSite && (
          <Button
            className="w-full min-h-[44px] justify-center"
            onClick={onUploadSite}
          >
            <Upload size={16} aria-hidden="true" />
            Upload your site
          </Button>
        )}
      </Card>
    );
  }

  const explanation = explainDeployFailure(failure);

  async function handleCopyLog(): Promise<void> {
    try {
      await navigator.clipboard.writeText(explanation.rawLog);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in non-secure contexts
    }
  }

  return (
    <Card
      className={`border-red-500/30 bg-surface-900 space-y-4 overflow-hidden ${className}`}
      role="region"
      aria-label="Plain-English deploy failure explainer"
    >
      {/* Verdict header */}
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3.5">
        <div className="flex items-start gap-2.5">
          <AlertTriangle
            size={18}
            className="mt-0.5 shrink-0 text-red-400"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-snug text-red-200 break-words">
              {explanation.verdict}
            </p>
          </div>
        </div>
      </div>

      {/* What happened */}
      <div className="space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">
          What happened
        </h3>
        <p className="text-sm leading-relaxed text-ink break-words">
          {explanation.cause}
        </p>
      </div>

      {/* How to fix (numbered, max 3) */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#0FB5AE]">
          How to fix
        </h3>
        <ol className="space-y-2">
          {explanation.fixes.map((fix, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface-800/70 px-3 py-2.5 text-xs leading-relaxed text-ink"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0FB5AE]/15 text-xs font-bold text-[#0FB5AE]">
                {idx + 1}
              </span>
              <span className="min-w-0 flex-1 break-words pt-0.5">{fix}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Collapsed wrapped raw log + copy button (kept outside <summary> to avoid nested interactive elements) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-ink-mut">Diagnostic log</span>
          <button
            type="button"
            onClick={() => void handleCopyLog()}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-medium text-ink hover:border-[#0FB5AE]/40 hover:text-[#0FB5AE] transition-colors"
          >
            {copied ? (
              <>
                <Check size={14} className="text-[#0FB5AE]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy size={14} aria-hidden="true" />
                <span>Copy log</span>
              </>
            )}
          </button>
        </div>

        <details className="rounded-xl border border-hairline bg-black/50">
          <summary className="flex min-h-[44px] cursor-pointer select-none items-center justify-between px-3.5 text-xs font-medium text-ink-mut hover:text-ink transition-colors">
            <span>Show raw log</span>
          </summary>
          <pre className="max-h-64 overflow-y-auto overflow-x-hidden border-t border-hairline p-3.5 font-mono text-xs leading-relaxed text-ink-mut whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
            {explanation.rawLog}
          </pre>
        </details>
      </div>

      {/* Primary & secondary thumb-zone CTAs */}
      {(onRetry || onUploadFixed) && (
        <div className="flex flex-col gap-2 pt-1">
          {explanation.primaryAction === 'upload' && onUploadFixed ? (
            <>
              <Button
                className="w-full min-h-[48px] justify-center bg-[#0FB5AE] text-[#0F1117] hover:bg-[#0FB5AE]/90"
                onClick={onUploadFixed}
              >
                <Upload size={16} aria-hidden="true" />
                Upload fixed folder
              </Button>
              {onRetry && (
                <Button
                  variant="secondary"
                  className="w-full min-h-[44px] justify-center"
                  onClick={onRetry}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  Retry deploy
                </Button>
              )}
            </>
          ) : (
            <>
              {onRetry && (
                <Button
                  className="w-full min-h-[48px] justify-center bg-[#0FB5AE] text-[#0F1117] hover:bg-[#0FB5AE]/90"
                  onClick={onRetry}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  Retry deploy
                </Button>
              )}
              {onUploadFixed && (
                <Button
                  variant="secondary"
                  className="w-full min-h-[44px] justify-center"
                  onClick={onUploadFixed}
                >
                  <Upload size={16} aria-hidden="true" />
                  Upload fixed folder
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
