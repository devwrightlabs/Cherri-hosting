import Button from '../ui/Button';

export interface PaymentConfirmDetails {
  planName: string;
  periodLabel: string;
  planPi: number;
  feePi: number;
  totalPi: number;
  estimateNote?: string;
}

interface PaymentConfirmSheetProps {
  details: PaymentConfirmDetails;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function formatPi(amount: number): string {
  return amount.toLocaleString(undefined, { maximumFractionDigits: 7 });
}

export default function PaymentConfirmSheet({
  details,
  busy = false,
  onCancel,
  onConfirm,
}: PaymentConfirmSheetProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-hairline bg-surface-900 p-4 pb-[calc(env(safe-area-inset-bottom)+16px)] shadow-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-surface-700 sm:hidden" />
        <h2 className="font-display text-xl font-bold text-ink">Confirm Pi payment</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-mut">
          You&apos;re sending {formatPi(details.totalPi)} Pi to Cherri Hosting. You&apos;ll confirm in your Pi Wallet.
        </p>
        {details.estimateNote && (
          <p className="mt-2 text-xs leading-relaxed text-ink-mut">{details.estimateNote}</p>
        )}

        <dl className="mt-4 space-y-3 rounded-2xl border border-hairline bg-surface-800 px-4 py-4 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-mut">Plan</dt>
            <dd className="text-ink">{details.planName}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-mut">Period</dt>
            <dd className="text-ink">{details.periodLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-mut">Plan price</dt>
            <dd className="font-mono text-ink">{formatPi(details.planPi)} Pi</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-mut">Network / service fee</dt>
            <dd className="font-mono text-ink">{formatPi(details.feePi)} Pi</dd>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-hairline pt-3">
            <dt className="font-semibold text-ink">Total</dt>
            <dd className="font-mono font-semibold text-ink">{formatPi(details.totalPi)} Pi</dd>
          </div>
        </dl>

        <p className="mt-3 text-center text-xs text-ink-mut">
          Powered by PegPay · Non-custodial Pi Wallet confirmation
        </p>

        <button
          type="button"
          className="mt-2 min-h-[44px] w-full text-sm text-ink-mut underline"
          onClick={onCancel}
        >
          Cancel
        </button>
        <Button
          className="mt-2 w-full justify-center"
          onClick={onConfirm}
          isLoading={busy}
        >
          Send {formatPi(details.totalPi)} Pi
        </Button>
      </div>
    </div>
  );
}
