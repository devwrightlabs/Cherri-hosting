import { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import {
  PI_SHARE_COPIED_TOAST,
  PI_SHARE_TITLE,
  isPiInviteRewardsEligible,
  piShareBannerBody,
} from '../lib/piShareBanner';
import { useToast } from './ui/Toast';

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back to execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * "Share via Pi Browser" card. Fail-closed: the invite-rewards copy only
 * appears when PI_INVITE_REWARDS_ELIGIBLE is exactly true.
 */
export default function PiShareBanner({
  eligible,
  url,
}: {
  /** Optional explicit flag (e.g. from the server). Defaults to the Vite flag, then false. */
  eligible?: boolean | string;
  /** Link to share. Defaults to the Cherri Hosting origin. */
  url?: string;
}) {
  const isEligible = isPiInviteRewardsEligible(eligible);
  const { success, error } = useToast();
  const [copied, setCopied] = useState(false);

  function shareUrl(): string {
    if (url) return url;
    if (typeof window !== 'undefined') return window.location.origin + '/';
    return 'https://cherri-hosting-app.pages.dev/';
  }

  async function handleShare() {
    const link = shareUrl();
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: (d: ShareData) => Promise<void> }) : undefined;
    if (nav?.share) {
      try {
        await nav.share({ title: 'Cherri Hosting', text: 'Host your Pi app with Cherri Hosting', url: link });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        /* fall through to clipboard */
      }
    }
    const ok = await copyToClipboard(link);
    if (ok) {
      setCopied(true);
      success(PI_SHARE_COPIED_TOAST);
      window.setTimeout(() => setCopied(false), 2400);
    } else {
      error('Could not copy the link. Your data is safe — copy it from the address bar instead.');
    }
  }

  return (
    <section
      aria-labelledby="pi-share-banner-heading"
      data-pi-share-banner={isEligible ? 'eligible' : 'generic'}
      className="mx-auto w-full rounded-3xl border border-[#0FB5AE]/25 bg-[#0F1117] p-5 shadow-[0_0_0_1px_rgba(15,181,174,0.06),0_12px_32px_-16px_rgba(15,181,174,0.35)]"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#0FB5AE]/30 bg-[#0FB5AE]/10 text-[#0FB5AE]"
        >
          <Share2 size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="pi-share-banner-heading" className="font-display text-base font-bold text-ink">
            {PI_SHARE_TITLE}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-mut" data-pi-share-body>
            {piShareBannerBody(isEligible)}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => void handleShare()}
        className="mt-4 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0FB5AE] px-4 text-sm font-semibold text-[#0F1117] transition-colors hover:bg-[#0FB5AE]/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0FB5AE]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0F1117]"
        aria-label="Share Cherri Hosting via Pi Browser"
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Share2 size={16} aria-hidden="true" />}
        <span>{copied ? 'Copied' : 'Share'}</span>
      </button>
    </section>
  );
}
