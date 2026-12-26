import { useRef, useState } from 'react';
import { FolderOpen, Sparkles, Wrench } from 'lucide-react';
import PreUploadReviewCard from './PreUploadReviewCard';
import DeployFailureExplainerCard from './DeployFailureExplainerCard';
import {
  analyzePreUploadFiles,
  SAMPLE_PREUPLOAD_BUNDLES,
  type PreUploadReview,
} from '../../lib/preUploadReview';
import { SAMPLE_DEPLOY_FAILURE_LOGS } from '../../lib/deployFailureExplainer';

/**
 * Interactive client-side Preflight & Failure Explainer preview on /deploy.
 * Lets any visitor (even before signing in with Pi) inspect a real local folder
 * or sample bundle with GS-CH-1 and test CH-1 plain-English deploy failure
 * explanations right on /deploy — zero backend calls, pure client-side.
 */
export default function DeployPreflightLab() {
  const [activeTab, setActiveTab] = useState<'preflight' | 'explainer'>('preflight');
  const [selectedSampleId, setSelectedSampleId] = useState<string>(SAMPLE_PREUPLOAD_BUNDLES[0].id);
  const [customReview, setCustomReview] = useState<{ name: string; review: PreUploadReview } | null>(
    null,
  );
  const [selectedFailureId, setSelectedFailureId] = useState<string>(
    SAMPLE_DEPLOY_FAILURE_LOGS[0].id,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeSample =
    SAMPLE_PREUPLOAD_BUNDLES.find((b) => b.id === selectedSampleId) ??
    SAMPLE_PREUPLOAD_BUNDLES[0];
  const activeReview = customReview?.review ?? analyzePreUploadFiles(activeSample.files);
  const activeBundleName = customReview?.name ?? activeSample.label;

  const activeFailure =
    SAMPLE_DEPLOY_FAILURE_LOGS.find((f) => f.id === selectedFailureId) ??
    SAMPLE_DEPLOY_FAILURE_LOGS[0];

  function handleLocalFiles(e: React.ChangeEvent<HTMLInputElement>): void {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list).map((f) => ({
      path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      size: f.size,
    }));
    setCustomReview({
      name: `Local selection (${files.length} files)`,
      review: analyzePreUploadFiles(files),
    });
    e.target.value = '';
  }

  return (
    <section
      aria-labelledby="preflight-lab-heading"
      className="mt-6 rounded-3xl border border-hairline bg-surface-900/90 p-5 space-y-4"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">
          Try before you sign in
        </p>
        <h2 id="preflight-lab-heading" className="font-display text-lg font-bold text-ink">
          Pre-upload review &amp; failure explainer
        </h2>
        <p className="text-xs leading-relaxed text-ink-mut">
          Inspect a sample bundle or your own files locally, or see how Cherri translates cryptic deploy errors into plain-English fixes.
        </p>
      </div>

      {/* Mode toggle */}
      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Deploy tools preview">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'preflight'}
          onClick={() => setActiveTab('preflight')}
          className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
            activeTab === 'preflight'
              ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
              : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
          }`}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>Pre-upload check</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'explainer'}
          onClick={() => setActiveTab('explainer')}
          className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
            activeTab === 'explainer'
              ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
              : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
          }`}
        >
          <Wrench size={14} aria-hidden="true" />
          <span>Failure explainer</span>
        </button>
      </div>

      {activeTab === 'preflight' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {SAMPLE_PREUPLOAD_BUNDLES.map((bundle) => {
              const selected = !customReview && selectedSampleId === bundle.id;
              return (
                <button
                  key={bundle.id}
                  type="button"
                  onClick={() => {
                    setCustomReview(null);
                    setSelectedSampleId(bundle.id);
                  }}
                  className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
                      : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
                  }`}
                >
                  {bundle.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-medium text-ink hover:border-[#0FB5AE]/40 transition-colors"
            >
              <FolderOpen size={14} aria-hidden="true" />
              <span>Check my files</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleLocalFiles}
              className="hidden"
              aria-label="Select local files to review before upload"
            />
          </div>

          <PreUploadReviewCard
            review={activeReview}
            bundleName={activeBundleName}
            isPreviewOnly
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {SAMPLE_DEPLOY_FAILURE_LOGS.map((sample) => {
              const selected = selectedFailureId === sample.id;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => setSelectedFailureId(sample.id)}
                  className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
                      : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
                  }`}
                >
                  {sample.label}
                </button>
              );
            })}
          </div>

          <DeployFailureExplainerCard failure={activeFailure.input} />
        </div>
      )}
    </section>
  );
}
