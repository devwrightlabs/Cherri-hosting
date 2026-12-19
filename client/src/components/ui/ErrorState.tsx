import Button from './Button';

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry: () => void;
}

export default function ErrorState({
  title = 'Could not load this screen',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="rounded-2xl border border-hairline bg-surface-900 px-4 py-6 text-center">
      <h2 className="font-display text-lg font-bold text-ink">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-mut">{message}</p>
      <p className="mt-2 text-sm text-ink-mut">Your projects and billing history are still saved.</p>
      <Button className="mt-4 w-full justify-center" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
