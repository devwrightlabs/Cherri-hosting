import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import Skeleton from '../components/ui/Skeleton';
import EmptyState from '../components/ui/EmptyState';
import { useToast } from '../components/ui/Toast';
import { extractApiError } from '../lib/api';
import {
  operatorReviewApi,
  type ReviewQueueItem,
  type ReviewQueueStatus,
} from '../lib/operatorReviewApi';

const FILTERS: { id: ReviewQueueStatus; label: string }[] = [
  { id: 'PENDING', label: 'Pending' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'REJECTED', label: 'Rejected' },
];

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

function severityVariant(severity: string): 'error' | 'warning' | 'info' | 'default' {
  if (severity === 'critical') return 'error';
  if (severity === 'warning') return 'warning';
  if (severity === 'info') return 'info';
  return 'default';
}

function statusVariant(status: string): 'warning' | 'success' | 'error' | 'default' {
  if (status === 'PENDING') return 'warning';
  if (status === 'APPROVED') return 'success';
  if (status === 'REJECTED') return 'error';
  return 'default';
}

export default function OperatorReview() {
  const { error: toastError, success } = useToast();
  const [status, setStatus] = useState<ReviewQueueStatus>('PENDING');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<ReviewQueueItem[] | null>(null);
  const [access, setAccess] = useState<'ok' | 'denied' | 'unconfigured' | 'error'>('ok');
  const [accessMessage, setAccessMessage] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const load = useCallback(async () => {
    try {
      const res = await operatorReviewApi.list(status, page, pageSize);
      setItems(res.data.items);
      setTotal(res.data.total);
      setAccess('ok');
    } catch (err) {
      const ax = err as { response?: { status?: number } };
      const code = ax.response?.status;
      if (code === 403) {
        setAccess('denied');
        setAccessMessage('Operator access required.');
        setItems([]);
        return;
      }
      if (code === 503) {
        setAccess('unconfigured');
        setAccessMessage(extractApiError(err, 'Operator console is not configured.'));
        setItems([]);
        return;
      }
      setAccess('error');
      setItems([]);
      toastError(extractApiError(err, 'Could not load the review queue.'));
    }
  }, [page, status, toastError]);

  useEffect(() => {
    void load();
  }, [load]);

  function switchStatus(next: ReviewQueueStatus) {
    setStatus(next);
    setPage(1);
    setOpenId(null);
    setRejectFor(null);
    setReason('');
  }

  async function handleApprove(id: string) {
    setBusyId(id);
    try {
      await operatorReviewApi.approve(id);
      success('Site approved and published.');
      setOpenId(null);
      await load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not approve this site.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    const trimmed = reason.trim();
    if (!trimmed) {
      toastError('Write a reason the owner will see.');
      return;
    }
    setBusyId(id);
    try {
      await operatorReviewApi.reject(id, trimmed);
      success('Site rejected. The owner has been notified.');
      setRejectFor(null);
      setReason('');
      setOpenId(null);
      await load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not reject this site.'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AppShell>
      <div className="w-full max-w-[430px] min-w-0 overflow-x-hidden space-y-6">
      <PageHeader
        eyebrow="Operator"
        title="Review queue"
        subtitle="Sites the content scanner held. Approve publishes the scanned files. Reject keeps them offline and tells the owner why."
      />

      <div className="flex flex-wrap gap-2 min-w-0">
        {FILTERS.map((filter) => {
          const active = filter.id === status;
          return (
            <button
              key={filter.id}
              type="button"
              onClick={() => switchStatus(filter.id)}
              className={`min-h-[44px] px-3 rounded-full text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-cherry-500/15 text-cherry-200 border-cherry-500/40'
                  : 'bg-surface-900 text-ink-mut border-hairline hover:text-ink'
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      {items === null && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {items !== null && access === 'denied' && (
        <EmptyState
          title="Operator access required"
          description={accessMessage || 'Only operators can review flagged sites.'}
          action={
            <Link to="/account">
              <Button variant="secondary">Back to account</Button>
            </Link>
          }
        />
      )}

      {items !== null && access === 'unconfigured' && (
        <EmptyState
          title="Review queue is not configured"
          description={accessMessage}
        />
      )}

      {items !== null && access === 'error' && (
        <EmptyState
          title="Could not load the queue"
          description="The review queue did not respond. Try again in a moment."
          action={
            <Button variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      )}

      {items !== null && access === 'ok' && items.length === 0 && (
        <EmptyState
          title={status === 'PENDING' ? 'Queue is clear' : `No ${status.toLowerCase()} reviews`}
          description={
            status === 'PENDING'
              ? 'Flagged deploys will land here until you approve or reject them.'
              : 'Nothing in this filter yet.'
          }
        />
      )}

      {items !== null && access === 'ok' && items.length > 0 && (
        <div className="space-y-3">
          {items.map((item) => {
            const open = openId === item.deploymentId;
            const rejecting = rejectFor === item.deploymentId;
            const busy = busyId === item.deploymentId;
            return (
              <Card key={item.deploymentId} className="space-y-3">
                <button
                  type="button"
                  className="w-full text-left"
                  onClick={() => setOpenId(open ? null : item.deploymentId)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-semibold text-ink truncate">{item.projectName}</h2>
                      <p className="text-xs text-ink-mut mt-1">
                        {item.owner.username} · {formatWhen(item.createdAt)}
                      </p>
                    </div>
                    <Badge variant={statusVariant(item.reviewStatus)} dot>
                      {item.reviewStatus === 'PENDING'
                        ? 'Pending'
                        : item.reviewStatus === 'APPROVED'
                          ? 'Approved'
                          : 'Rejected'}
                    </Badge>
                  </div>
                  <p className="text-xs text-ink-mut mt-3">
                    {item.findings.length} finding{item.findings.length === 1 ? '' : 's'}
                    {item.scanVerdict ? ` · ${item.scanVerdict}` : ''}
                    {item.holdAvailable ? ' · upload held' : ' · upload unavailable'}
                  </p>
                </button>

                {open && (
                  <div className="space-y-4 pt-1 border-t border-hairline">
                    <dl className="grid grid-cols-1 gap-2 text-xs">
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-mut">Deployment</dt>
                        <dd className="font-mono text-ink truncate">{item.deploymentId}</dd>
                      </div>
                      <div className="flex justify-between gap-3">
                        <dt className="text-ink-mut">Site status</dt>
                        <dd className="text-ink">{item.deploymentStatus}</dd>
                      </div>
                      {item.reviewedByPiUserId && (
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-mut">Reviewer</dt>
                          <dd className="font-mono text-ink truncate">{item.reviewedByPiUserId}</dd>
                        </div>
                      )}
                      {item.reviewedAt && (
                        <div className="flex justify-between gap-3">
                          <dt className="text-ink-mut">Decided</dt>
                          <dd className="text-ink">{formatWhen(item.reviewedAt)}</dd>
                        </div>
                      )}
                    </dl>

                    {item.rejectionReason && (
                      <p className="text-sm text-red-300 leading-relaxed">{item.rejectionReason}</p>
                    )}

                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-mut">
                        Scanner findings
                      </p>
                      {item.findings.length === 0 ? (
                        <p className="text-sm text-ink-mut">No findings were stored.</p>
                      ) : (
                        item.findings.map((finding, index) => (
                          <div key={`${finding.type}-${index}`} className="rounded-xl bg-surface-800 border border-hairline p-3">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-mono text-ink">{finding.type}</span>
                              <Badge variant={severityVariant(finding.severity)}>{finding.severity}</Badge>
                            </div>
                            <p className="text-sm text-ink leading-relaxed">{finding.description}</p>
                            {finding.file && (
                              <p className="text-xs text-ink-mut mt-1 font-mono">{finding.file}</p>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    {item.events.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-mut">
                          Audit
                        </p>
                        <ol className="space-y-2">
                          {item.events.map((event) => (
                            <li key={event.id} className="text-xs text-ink-mut">
                              <span className="text-ink font-medium">{event.action}</span>
                              {' · '}
                              {formatWhen(event.createdAt)}
                              {event.actorPiUserId ? ` · ${event.actorPiUserId}` : ' · scanner'}
                              {event.note ? <span className="block text-ink mt-0.5">{event.note}</span> : null}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {item.reviewStatus === 'PENDING' && (
                      <div className="space-y-3">
                        {!rejecting && (
                          <div className="flex gap-2">
                            <Button
                              className="flex-1"
                              isLoading={busy}
                              disabled={!item.holdAvailable || busy}
                              onClick={() => void handleApprove(item.deploymentId)}
                            >
                              Approve
                            </Button>
                            <Button
                              className="flex-1"
                              variant="danger"
                              disabled={busy}
                              onClick={() => {
                                setRejectFor(item.deploymentId);
                                setReason('');
                              }}
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                        {!item.holdAvailable && !rejecting && (
                          <p className="text-xs text-amber-200 leading-relaxed">
                            The scanned upload is no longer on this server, so Approve cannot publish it. Reject it, or ask the owner to submit again.
                          </p>
                        )}
                        {rejecting && (
                          <div className="space-y-2">
                            <label className="block text-xs font-medium text-ink-mut" htmlFor={`reason-${item.deploymentId}`}>
                              Reason the owner will see
                            </label>
                            <textarea
                              id={`reason-${item.deploymentId}`}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                              rows={4}
                              maxLength={1000}
                              placeholder="What needs to change before this site can be published?"
                              className="w-full bg-surface-800 border border-surface-600 rounded-xl px-4 py-3 text-ink text-sm placeholder:text-ink-mut/60 focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 resize-y"
                            />
                            <div className="flex gap-2">
                              <Button
                                variant="danger"
                                className="flex-1"
                                isLoading={busy}
                                disabled={!reason.trim() || busy}
                                onClick={() => void handleReject(item.deploymentId)}
                              >
                                Reject site
                              </Button>
                              <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() => {
                                  setRejectFor(null);
                                  setReason('');
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {access === 'ok' && total > pageSize && (
        <div className="flex items-center justify-between gap-3">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span className="text-xs text-ink-mut">
            Page {page} of {pageCount}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pageCount}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}
      </div>
    </AppShell>
  );
}
