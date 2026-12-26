import { useRef, useState } from 'react';
import { FolderOpen, Sparkles, Wrench } from 'lucide-react';
import PreUploadReviewCard from './PreUploadReviewCard';
import DeployFailureExplainerCard from './DeployFailureExplainerCard';
import {
  analyzePreUploadFiles,
  excludeSecretFiles,
  secretExclusionToast,
  SAMPLE_PREUPLOAD_BUNDLES,
  type PreUploadFileInput,
} from '../../lib/preUploadReview';
import { useToast } from '../ui/Toast';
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
  // Source file lists are kept (not just the computed review) so the 1-tap
  // "Exclude secret files & continue" action can strip secrets in place.
  const [customFiles, setCustomFiles] = useState<{ name: string; files: PreUploadFileInput[] } | null>(
    null,
  );
  const [sampleOverrides, setSampleOverrides] = useState<Record<string, PreUploadFileInput[]>>({});
  const [excludedNotice, setExcludedNotice] = useState('');
  const { success } = useToast();
  const [selectedFailureId, setSelectedFailureId] = useState<string>(
    SAMPLE_DEPLOY_FAILURE_LOGS[0].id,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeSample =
    SAMPLE_PREUPLOAD_BUNDLES.find((b) => b.id === selectedSampleId) ??
    SAMPLE_PREUPLOAD_BUNDLES[0];
  const activeFiles =
    customFiles?.files ?? sampleOverrides[activeSample.id] ?? activeSample.files;
  const activeReview = analyzePreUploadFiles(activeFiles);
  const activeBundleName = customFiles?.name ?? activeSample.label;

  function handleExcludeSecrets(): void {
    const { kept, excluded } = excludeSecretFiles(activeFiles);
    if (excluded.length === 0) return;
    if (customFiles) {
      setCustomFiles({ ...customFiles, files: kept });
    } else {
      setSampleOverrides((prev) => ({ ...prev, [activeSample.id]: kept }));
    }
    const computed = analyzePreUploadFiles(kept);
    const message = secretExclusionToast(excluded.length, computed.readyToDeploy);
    setExcludedNotice(message);
    success(message);
  }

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
    setCustomFiles({
      name: `Local selection (${files.length} files)`,
      files,
    });
    setExcludedNotice('');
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
              const selected = !customFiles && selectedSampleId === bundle.id;
              return (
                <button
                  key={bundle.id}
                  type="button"
                  onClick={() => {
                    setCustomFiles(null);
                    setSelectedSampleId(bundle.id);
                    setExcludedNotice('');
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
            onExcludeSecrets={handleExcludeSecrets}
            excludedNotice={excludedNotice}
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
