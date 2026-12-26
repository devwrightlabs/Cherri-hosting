import { AlertTriangle, CheckCircle2, FileWarning, FolderSearch, ShieldAlert, ShieldCheck, Upload } from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import type { PreUploadReview } from '../../lib/preUploadReview';

export interface PreUploadReviewCardProps {
  review: PreUploadReview | null;
  bundleName?: string;
  isLoading?: boolean;
  error?: string;
  onRetry?: () => void;
  onConfirmDeploy?: () => void;
  onChooseDifferent?: () => void;
  confirmLabel?: string;
  isPreviewOnly?: boolean;
  /**
   * 1-tap "Exclude secret files & continue": strips flagged secret files from
   * the staged list in place and re-runs the review. Shown only while the
   * review reports a secret-file warning.
   */
  onExcludeSecrets?: () => void;
  /** Inline confirmation shown after secrets were excluded (in addition to the toast). */
  excludedNotice?: string;
}

export default function PreUploadReviewCard({
  review,
  bundleName,
  isLoading = false,
  error = '',
  onRetry,
  onConfirmDeploy,
  onChooseDifferent,
  confirmLabel,
  isPreviewOnly = false,
  onExcludeSecrets,
  excludedNotice = '',
}: PreUploadReviewCardProps) {
  if (isLoading) {
    return (
      <Card className="space-y-3" aria-busy="true">
        <div className="h-5 w-44 rounded-lg bg-surface-800 animate-pulse" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-16 rounded-xl bg-surface-800 animate-pulse" />
          <div className="h-16 rounded-xl bg-surface-800 animate-pulse" />
        </div>
        <div className="h-24 rounded-xl bg-surface-800 animate-pulse" />
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="border-red-500/30 bg-red-500/10 space-y-3" role="alert">
        <p className="text-sm font-semibold text-red-200">Could not inspect your files</p>
        <p className="text-xs text-ink-mut leading-relaxed">{error}</p>
        {onRetry && (
          <Button variant="secondary" className="w-full min-h-[44px] justify-center" onClick={onRetry}>
            Retry review
          </Button>
        )}
      </Card>
    );
  }

  if (!review) {
    return (
      <Card className="text-center py-6 space-y-2">
        <FolderSearch size={22} className="mx-auto text-[#0FB5AE]" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">Pre-upload file review</p>
        <p className="text-xs text-ink-mut leading-relaxed">
          Choose a folder or ZIP to check root index.html, skipped files, and largest assets before uploading.
        </p>
      </Card>
    );
  }

  const indexOk = review.indexHtmlStatus === 'root' || review.indexHtmlStatus === 'zip';
  const primaryText =
    confirmLabel ??
    `Deploy ${review.includedCount} file${review.includedCount === 1 ? '' : 's'}`;

  return (
    <Card
      className="border-[#0FB5AE]/30 bg-surface-900 space-y-4 overflow-hidden"
      role="region"
      aria-label="Pre-upload file review"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#0FB5AE]">
            Pre-upload review
          </p>
          <h3 className="mt-0.5 text-sm font-semibold text-ink truncate">
            {bundleName || 'Selected bundle'}
          </h3>
        </div>
        <span
          className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
            review.readyToDeploy
              ? 'border-[#0FB5AE]/40 bg-[#0FB5AE]/15 text-[#0FB5AE]'
              : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
          }`}
        >
          {review.readyToDeploy ? 'Ready' : 'Fix before deploy'}
        </span>
      </div>

      {/* File count + Total size tiles */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-hairline bg-surface-800/80 p-3">
          <p className="text-xs text-ink-mut">Files to upload</p>
          <p className="mt-1 font-mono text-lg font-bold text-ink">
            {review.includedCount.toLocaleString()}
          </p>
          {review.skippedFiles.length > 0 && (
            <p className="mt-0.5 text-xs text-ink-mut">
              {review.skippedFiles.length} skipped
            </p>
          )}
        </div>
        <div className="rounded-xl border border-hairline bg-surface-800/80 p-3">
          <p className="text-xs text-ink-mut">Total size</p>
          <p className="mt-1 font-mono text-lg font-bold text-ink">
            {review.formattedTotalSize}
          </p>
          <p className="mt-0.5 text-xs text-ink-mut">
            {review.oversizedCount > 0
              ? `${review.oversizedCount} large file${review.oversizedCount === 1 ? '' : 's'}`
              : 'Within edge target'}
          </p>
        </div>
      </div>

      {/* Root index.html check */}
      <div
        className={`rounded-xl border p-3.5 ${
          indexOk
            ? 'border-[#0FB5AE]/30 bg-[#0FB5AE]/10'
            : 'border-amber-500/35 bg-amber-500/10'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {indexOk ? (
            <CheckCircle2
              size={18}
              className="mt-0.5 shrink-0 text-[#0FB5AE]"
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              size={18}
              className="mt-0.5 shrink-0 text-amber-400"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink">
              {review.indexHtmlStatus === 'root'
                ? 'Root index.html check passed'
                : review.indexHtmlStatus === 'zip'
                  ? 'ZIP archive ready for extraction'
                  : review.indexHtmlStatus === 'nested'
                    ? 'index.html is nested in a subfolder'
                    : 'Missing root index.html'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-ink-mut break-words">
              {review.indexHtmlHint}
            </p>
          </div>
        </div>
      </div>

      {/* Secret file warning banner */}
      {review.hasSecretWarning && (
        <div
          className="rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 flex items-start gap-2.5"
          role="alert"
        >
          <ShieldAlert size={18} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-red-200">
              Secret file detected and excluded
            </p>
            <p className="mt-1 text-xs leading-relaxed text-ink-mut">
              Files like .env or private keys are skipped automatically so credentials are never published to the edge.
              {onExcludeSecrets
                ? ' Remove them from your selection in one tap and keep going — no need to pick your files again.'
                : ''}
            </p>
          </div>
        </div>
      )}

      {onExcludeSecrets && review.hasSecretWarning && (
          <button
            type="button"
            onClick={onExcludeSecrets}
            data-testid="exclude-secret-files"
            className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0FB5AE] px-4 text-sm font-semibold text-[#0F1117] hover:bg-[#0FB5AE]/90 focus:outline-none focus:ring-2 focus:ring-[#0FB5AE] focus:ring-offset-2 focus:ring-offset-[#0F1117] transition-colors"
          >
            <ShieldCheck size={18} aria-hidden="true" />
            <span>Exclude secret files &amp; continue</span>
          </button>
      )}

      {excludedNotice && !review.hasSecretWarning && (
        <div
          className="rounded-xl border border-[#0FB5AE]/35 bg-[#0FB5AE]/10 p-3.5 flex items-start gap-2.5"
          role="status"
        >
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-xs font-medium leading-relaxed text-ink">{excludedNotice}</p>
        </div>
      )}

      {/* Skipped / ignored files */}
      {review.skippedFiles.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <FileWarning size={14} className="text-amber-400 shrink-0" aria-hidden="true" />
            <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">
              Skipped files ({review.skippedFiles.length})
            </h4>
          </div>
          <ul className="space-y-1.5 max-h-40 overflow-y-auto">
            {review.skippedFiles.slice(0, 8).map((item) => (
              <li
                key={item.path}
                className="rounded-lg border border-hairline bg-surface-800/60 px-3 py-2 text-xs"
              >
                <p className="font-mono text-ink break-all">{item.path}</p>
                <p className={`mt-0.5 ${item.isSecretRisk ? 'text-red-300 font-medium' : 'text-ink-mut'}`}>
                  {item.reason}
                </p>
              </li>
            ))}
          </ul>
          {review.skippedFiles.length > 8 && (
            <p className="text-xs text-ink-mut">
              +{review.skippedFiles.length - 8} more skipped files
            </p>
          )}
        </div>
      )}

      {/* Largest 5 files */}
      {review.largestFiles.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">
            Largest files (top {review.largestFiles.length})
          </h4>
          <ul className="space-y-2">
            {review.largestFiles.map((file) => (
              <li
                key={file.path}
                className="rounded-lg border border-hairline bg-surface-800/50 px-3 py-2 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-ink truncate min-w-0 flex-1">
                    {file.path}
                  </span>
                  <span
                    className={`shrink-0 font-mono font-medium ${
                      file.isOversized ? 'text-amber-300' : 'text-ink-mut'
                    }`}
                  >
                    {file.formattedSize}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-700">
                  <div
                    className={`h-full rounded-full ${
                      file.isOversized ? 'bg-amber-400' : 'bg-[#0FB5AE]'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(4, file.percentOfBundle))}%` }}
                  />
                </div>
                {file.isOversized && (
                  <p className="text-xs text-amber-300">
                    Large asset — consider compressing before deploy for faster Pi Browser loads.
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Action buttons */}
      {!isPreviewOnly && (onConfirmDeploy || onChooseDifferent) && (
        <div className="flex flex-col gap-2 pt-1">
          {onConfirmDeploy && (
            <Button
              disabled={review.includedCount === 0}
              className="w-full min-h-[48px] justify-center bg-[#0FB5AE] text-[#0F1117] hover:bg-[#0FB5AE]/90"
              onClick={onConfirmDeploy}
            >
              <Upload size={16} aria-hidden="true" />
              {primaryText}
            </Button>
          )}
          {onChooseDifferent && (
            <Button
              variant="secondary"
              className="w-full min-h-[44px] justify-center"
              onClick={onChooseDifferent}
            >
              Choose different files
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
