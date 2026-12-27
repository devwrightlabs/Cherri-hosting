import { useState } from 'react';
import { piBrowserOpenLink } from '../../lib/piBrowserEnv';

/**
 * Sign-in notice shown under a "Sign in with Pi" button.
 * - Outside Pi Browser after the sign-in timeout: "Open in Pi Browser" with a
 *   copyable https link (keeps ?plan= so a chosen upgrade resumes).
 * - Inside Pi Browser while the prompt is pending: a quiet, non-destructive hint.
 * Never renders another "Sign in with Pi" control.
 */
export default function PiBrowserSignInNotice({
  notice,
  needsPiBrowser,
  error,
}: {
  notice: string | null;
  needsPiBrowser: boolean;
  error?: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const text = notice ?? error ?? null;
  if (!text) return null;

  if (!needsPiBrowser) {
    return (
      <p className="mt-4 text-sm text-ink-mut" role="status" aria-live="polite" data-signin-notice="hint">
        {text}
      </p>
    );
  }

  const link = piBrowserOpenLink();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="mt-4 w-full rounded-2xl border border-[#0FB5AE]/35 bg-[#0FB5AE]/10 p-4 text-left"
      role="alert"
      data-signin-notice="pi-browser"
    >
      <p className="text-sm font-semibold text-ink">Open in Pi Browser</p>
      <p className="mt-1 text-sm leading-relaxed text-ink-mut">
        Pi sign-in only works inside Pi Browser. Copy this link, open Pi Browser, paste it into the
        address bar, then tap Sign in with Pi.
      </p>
      <label className="mt-3 block text-[12px] font-medium text-ink-mut" htmlFor="pi-browser-open-link">
        Link to open in Pi Browser
      </label>
      <input
        id="pi-browser-open-link"
        data-pi-browser-link
        readOnly
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        className="mt-1 block min-h-[44px] w-full min-w-0 rounded-xl border border-hairline bg-surface-900 px-3 text-[13px] text-ink"
      />
      <button
        type="button"
        onClick={() => void copy()}
        className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-surface-600 bg-surface-800 px-4 text-sm font-semibold text-ink"
      >
        {copied ? 'Link copied' : 'Copy link'}
      </button>
    </div>
  );
}
