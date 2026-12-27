import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ChevronUp,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Ticket,
} from 'lucide-react';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import Skeleton from '../components/ui/Skeleton';
import ErrorState from '../components/ui/ErrorState';
import { useToast } from '../components/ui/Toast';
import {
  supportApi,
  supportHubApi,
  extractApiError,
  type FeedbackCategory,
  type FeedbackItem,
  type SupportHealth,
  type SupportTicket,
} from '../lib/api';
import { usePiAuth } from '../hooks/usePiAuth';
import PiBrowserSignInNotice from '../components/pi/PiBrowserSignInNotice';

const CATEGORIES: Array<'All' | FeedbackCategory> = [
  'All',
  'Feature Request',
  'Hosting & Edge',
  'Pi Payments',
  'Bug Report',
  'Templates',
];

const FEEDBACK_ONLY_CATEGORIES: FeedbackCategory[] = [
  'Feature Request',
  'Hosting & Edge',
  'Pi Payments',
  'Bug Report',
  'Templates',
];

function statusLabel(status: FeedbackItem['status']): { text: string; tone: string } {
  if (status === 'shipped') return { text: 'Shipped', tone: 'border-live/40 bg-live/15 text-live' };
  if (status === 'in_progress') return { text: 'Building', tone: 'border-[#0FB5AE]/40 bg-[#0FB5AE]/15 text-[#0FB5AE]' };
  if (status === 'planned') return { text: 'Planned', tone: 'border-gold/40 bg-gold/10 text-gold' };
  return { text: 'Open', tone: 'border-hairline bg-surface-800 text-ink-mut' };
}

function ticketBadge(status: SupportTicket['status']): { label: string; variant: 'default' | 'success' | 'warning' } {
  if (status === 'CLOSED') return { label: 'Resolved', variant: 'success' };
  if (status === 'AWAITING_USER') return { label: 'Reply ready', variant: 'warning' };
  return { label: 'Open', variant: 'default' };
}

export function SupportHubContent() {
  const { isAuthenticated, isLoading: authLoading, signIn, error: authError, notice: authNotice, needsPiBrowser } = usePiAuth();
  const { success, error: toastError } = useToast();

  const [activeTab, setActiveTab] = useState<'feedback' | 'tickets'>('feedback');
  const [selectedCategory, setSelectedCategory] = useState<'All' | FeedbackCategory>('All');

  // Platform Health (Creative Upgrade #2)
  const [health, setHealth] = useState<SupportHealth | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);

  // Public Feedback Board state
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [fbState, setFbState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [showFbForm, setShowFbForm] = useState(false);
  const [fbTitle, setFbTitle] = useState('');
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('Feature Request');
  const [fbDesc, setFbDesc] = useState('');
  const [fbSubmitting, setFbSubmitting] = useState(false);
  const [upvotingId, setUpvotingId] = useState<string | null>(null);

  // Private Pi-Scoped Support Tickets state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [tktState, setTktState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [showTktForm, setShowTktForm] = useState(false);
  const [tktSubject, setTktSubject] = useState('');
  const [tktBody, setTktBody] = useState('');
  const [tktSubmitting, setTktSubmitting] = useState(false);

  const loadHealth = useCallback(() => {
    setHealthBusy(true);
    supportHubApi
      .health()
      .then((res) => setHealth(res.data))
      .catch(() => setHealth(null))
      .finally(() => setHealthBusy(false));
  }, []);

  const loadFeedback = useCallback((cat: 'All' | FeedbackCategory) => {
    setFbState('loading');
    supportHubApi
      .listFeedback(cat)
      .then((res) => {
        setFeedback(res.data.items || []);
        setFbState('ready');
      })
      .catch(() => {
        setFbState('error');
      });
  }, []);

  const loadTickets = useCallback(() => {
    if (!isAuthenticated) {
      setTickets([]);
      setTktState('idle');
      return;
    }
    setTktState('loading');
    supportApi
      .list()
      .then((res) => {
        setTickets(res.data.tickets || []);
        setTktState('ready');
      })
      .catch(() => {
        setTktState('error');
      });
  }, [isAuthenticated]);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  useEffect(() => {
    loadFeedback(selectedCategory);
  }, [loadFeedback, selectedCategory]);

  useEffect(() => {
    if (activeTab === 'tickets') {
      loadTickets();
    }
  }, [activeTab, loadTickets]);

  async function handleUpvote(item: FeedbackItem) {
    if (upvotingId === item.id) return;
    setUpvotingId(item.id);
    const prev = feedback;
    // Optimistic update
    setFeedback((list) =>
      list.map((entry) =>
        entry.id === item.id
          ? {
              ...entry,
              upvoted: !entry.upvoted,
              votes: entry.upvoted ? Math.max(0, entry.votes - 1) : entry.votes + 1,
            }
          : entry,
      ),
    );
    try {
      const res = await supportHubApi.upvoteFeedback(item.id);
      const updated = res.data.item;
      setFeedback((list) => list.map((entry) => (entry.id === updated.id ? updated : entry)));
      success(updated.upvoted ? 'Upvoted feedback!' : 'Upvote removed');
    } catch (err) {
      setFeedback(prev);
      toastError(extractApiError(err, 'Could not update vote. Please try again.'));
    } finally {
      setUpvotingId(null);
    }
  }

  async function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    const title = fbTitle.trim();
    const description = fbDesc.trim();
    if (title.length < 3) {
      toastError('Please enter a title (at least 3 characters).');
      return;
    }
    if (description.length < 10) {
      toastError('Please add a short description (at least 10 characters).');
      return;
    }
    setFbSubmitting(true);
    try {
      const res = await supportHubApi.createFeedback({
        title,
        category: fbCategory,
        description,
      });
      setFeedback((list) => [res.data.item, ...list]);
      setFbTitle('');
      setFbDesc('');
      setShowFbForm(false);
      success('Feedback posted to the Pioneer board!');
    } catch (err) {
      toastError(extractApiError(err, 'Could not submit feedback.'));
    } finally {
      setFbSubmitting(false);
    }
  }

  async function handleSubmitTicket(e: React.FormEvent) {
    e.preventDefault();
    const subject = tktSubject.trim();
    const body = tktBody.trim();
    if (!subject || !body) {
      toastError('Please enter both a subject and message.');
      return;
    }
    setTktSubmitting(true);
    try {
      const res = await supportApi.create(subject, body);
      setTickets((list) => [res.data.ticket, ...list]);
      setTktSubject('');
      setTktBody('');
      setShowTktForm(false);
      success('Private support ticket opened!');
    } catch (err) {
      toastError(extractApiError(err, 'Could not open support ticket.'));
    } finally {
      setTktSubmitting(false);
    }
  }

  const content = (
    <div className="space-y-5">
      {/* Header */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">
          Support &amp; Feedback Hub
        </p>
        <h1 className="font-display text-2xl font-bold text-ink tracking-tight">
          Shape Cherri Hosting
        </h1>
        <p className="text-sm text-ink-mut leading-relaxed">
          Vote on Pioneer ideas, post feature requests, or open a private Pi-verified support ticket.
        </p>
      </div>

      {/* Creative Upgrade #2: Live Platform Health Strip */}
      <section
        aria-label="Live platform health"
        className="rounded-2xl border border-[#0FB5AE]/30 bg-[#121621] p-3.5 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-[#0FB5AE]" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wider text-ink">
              Live Platform Health
            </span>
          </div>
          <button
            type="button"
            onClick={loadHealth}
            disabled={healthBusy}
            aria-label="Refresh platform health"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-900 px-2.5 text-xs font-medium text-ink-mut hover:text-ink transition-colors"
          >
            <RefreshCw size={14} className={healthBusy ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-hairline bg-surface-950/70 px-2.5 py-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#0FB5AE]" aria-hidden="true" />
              <span className="text-[12px] font-semibold text-ink">Edge</span>
            </div>
            <p className="mt-1 text-[12px] text-ink-mut">
              {health ? health.edge.latencyMs + ' ms' : 'Checking'}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-950/70 px-2.5 py-2">
            <div className="flex items-center gap-1.5">
              <span
                className={
                  'h-2 w-2 rounded-full ' +
                  (health?.pegpay.isEstimate ? 'bg-gold' : 'bg-[#0FB5AE]')
                }
                aria-hidden="true"
              />
              <span className="text-[12px] font-semibold text-ink">PegPay</span>
            </div>
            <p className="mt-1 text-[12px] text-ink-mut">
              {health ? (health.pegpay.isEstimate ? 'Fallback' : 'Live') : 'Checking'}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface-950/70 px-2.5 py-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#0FB5AE]" aria-hidden="true" />
              <span className="text-[12px] font-semibold text-ink">Pi Auth</span>
            </div>
            <p className="mt-1 text-[12px] text-ink-mut">
              {health ? 'Ready' : 'Checking'}
            </p>
          </div>
        </div>
      </section>

      {/* Hub Tabs */}
      <div
        role="tablist"
        aria-label="Support hub sections"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-hairline bg-surface-900 p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'feedback'}
          onClick={() => setActiveTab('feedback')}
          className={[
            'min-h-[44px] rounded-xl px-3 py-2 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-1.5',
            activeTab === 'feedback'
              ? 'bg-[#0FB5AE] text-[#0F1117]'
              : 'text-ink-mut hover:text-ink',
          ].join(' ')}
        >
          <MessageSquarePlus size={16} aria-hidden="true" />
          Feedback Board
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tickets'}
          onClick={() => setActiveTab('tickets')}
          className={[
            'min-h-[44px] rounded-xl px-3 py-2 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-1.5',
            activeTab === 'tickets'
              ? 'bg-[#0FB5AE] text-[#0F1117]'
              : 'text-ink-mut hover:text-ink',
          ].join(' ')}
        >
          <Ticket size={16} aria-hidden="true" />
          Private Tickets
        </button>
      </div>

      {/* TAB 1: PUBLIC FEEDBACK BOARD */}
      {activeTab === 'feedback' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-ink">Pioneer Feedback</h2>
            <button
              type="button"
              onClick={() => setShowFbForm((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0FB5AE]/50 bg-[#0FB5AE]/15 px-3.5 text-xs font-semibold text-[#0FB5AE] hover:bg-[#0FB5AE]/25 transition-colors"
            >
              <MessageSquarePlus size={15} aria-hidden="true" />
              {showFbForm ? 'Close form' : 'Share feedback'}
            </button>
          </div>

          {showFbForm && (
            <form
              onSubmit={(e) => void handleSubmitFeedback(e)}
              className="rounded-2xl border border-[#0FB5AE]/35 bg-surface-900 p-4 space-y-3"
            >
              <p className="font-display text-sm font-bold text-ink">Post public feedback</p>
              <div className="space-y-1.5">
                <label htmlFor="fb-title" className="block text-xs font-medium text-ink-mut">
                  Title
                </label>
                <input
                  id="fb-title"
                  type="text"
                  required
                  minLength={3}
                  maxLength={120}
                  value={fbTitle}
                  onChange={(e) => setFbTitle(e.target.value)}
                  placeholder="Short summary of your idea or bug"
                  className="min-h-[44px] w-full rounded-xl border border-hairline bg-surface-950 px-3 text-sm text-ink placeholder:text-ink-mut/60 focus:border-[#0FB5AE] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="fb-category" className="block text-xs font-medium text-ink-mut">
                  Category
                </label>
                <select
                  id="fb-category"
                  value={fbCategory}
                  onChange={(e) => setFbCategory(e.target.value as FeedbackCategory)}
                  className="min-h-[44px] w-full rounded-xl border border-hairline bg-surface-950 px-3 text-sm text-ink focus:border-[#0FB5AE] focus:outline-none"
                >
                  {FEEDBACK_ONLY_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="fb-desc" className="block text-xs font-medium text-ink-mut">
                  Details
                </label>
                <textarea
                  id="fb-desc"
                  required
                  minLength={10}
                  maxLength={1500}
                  rows={3}
                  value={fbDesc}
                  onChange={(e) => setFbDesc(e.target.value)}
                  placeholder="What would make Cherri Hosting better for your Pi app?"
                  className="w-full rounded-xl border border-hairline bg-surface-950 p-3 text-sm text-ink placeholder:text-ink-mut/60 focus:border-[#0FB5AE] focus:outline-none"
                />
              </div>
              <Button
                type="submit"
                isLoading={fbSubmitting}
                className="w-full justify-center"
              >
                <Send size={15} aria-hidden="true" />
                Submit feedback
              </Button>
            </form>
          )}

          {/* Category filter chips */}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter feedback by category">
            {CATEGORIES.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedCategory(cat)}
                  className={[
                    'min-h-[44px] min-w-[44px] rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
                      : 'border-hairline bg-surface-900 text-ink-mut hover:text-ink',
                  ].join(' ')}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* 4 Real States: Loading, Error, Empty, Ready */}
          {fbState === 'loading' && (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-28 w-full rounded-2xl" />
              <Skeleton className="h-28 w-full rounded-2xl" />
            </div>
          )}

          {fbState === 'error' && (
            <ErrorState
              title="Could not load feedback board"
              message="Your ideas and votes are safe. Tap retry to reconnect."
              onRetry={() => loadFeedback(selectedCategory)}
            />
          )}

          {fbState === 'ready' && feedback.length === 0 && (
            <Card className="py-8 text-center space-y-3">
              <p className="font-display text-base font-semibold text-ink">
                No feedback in {selectedCategory} yet
              </p>
              <p className="text-sm text-ink-mut">
                Be the first Pioneer to request an improvement in this category.
              </p>
              <Button
                variant="secondary"
                onClick={() => {
                  if (selectedCategory !== 'All') setFbCategory(selectedCategory);
                  setShowFbForm(true);
                }}
              >
                Share an idea
              </Button>
            </Card>
          )}

          {fbState === 'ready' && feedback.length > 0 && (
            <div className="space-y-3">
              {feedback.map((item) => {
                const st = statusLabel(item.status);
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-hairline bg-surface-900 p-4 flex items-start gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => void handleUpvote(item)}
                      disabled={upvotingId === item.id}
                      aria-pressed={item.upvoted}
                      aria-label={(item.upvoted ? 'Remove upvote from ' : 'Upvote ') + item.title}
                      className={[
                        'shrink-0 min-h-[52px] min-w-[52px] rounded-xl border px-2 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors',
                        item.upvoted
                          ? 'border-[#0FB5AE] bg-[#0FB5AE]/20 text-[#0FB5AE]'
                          : 'border-hairline bg-surface-950 text-ink-mut hover:text-ink',
                      ].join(' ')}
                    >
                      <ChevronUp size={16} aria-hidden="true" />
                      <span className="font-mono text-xs font-bold">{item.votes}</span>
                    </button>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-hairline bg-surface-800 px-2 py-0.5 text-[12px] font-medium text-ink-mut">
                          {item.category}
                        </span>
                        <span className={'rounded-full border px-2 py-0.5 text-[12px] font-medium ' + st.tone}>
                          {st.text}
                        </span>
                      </div>
                      <h3 className="font-display text-sm font-bold text-ink leading-snug">
                        {item.title}
                      </h3>
                      <p className="text-xs text-ink-mut leading-relaxed">{item.description}</p>
                      <p className="text-[12px] text-ink-mut/80">
                        Posted by @{item.authorUsername}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PRIVATE PI-SCOPED SUPPORT TICKETS */}
      {activeTab === 'tickets' && (
        <div className="space-y-4">
          {!isAuthenticated ? (
            <Card className="border-[#0FB5AE]/30 p-5 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0FB5AE]/15 text-[#0FB5AE]">
                <Lock size={22} aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-display text-lg font-bold text-ink">
                  Private Pi-verified support
                </h2>
                <p className="text-sm text-ink-mut leading-relaxed">
                  Private support tickets are strictly scoped to your Pi identity so only you and
                  the Cherri team can view your deployment or billing threads.
                </p>
              </div>
              <Button
                className="w-full justify-center"
                onClick={signIn}
                isLoading={authLoading}
              >
                Sign in with Pi
              </Button>
              <PiBrowserSignInNotice notice={authNotice} needsPiBrowser={needsPiBrowser} error={authError} />
              <p className="inline-flex items-center justify-center gap-1.5 text-xs text-ink-mut">
                <ShieldCheck size={14} className="text-[#0FB5AE]" aria-hidden="true" />
                Zero email or password required
              </p>
            </Card>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-ink">Your Private Tickets</h2>
                <button
                  type="button"
                  onClick={() => setShowTktForm((v) => !v)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0FB5AE]/50 bg-[#0FB5AE]/15 px-3.5 text-xs font-semibold text-[#0FB5AE] hover:bg-[#0FB5AE]/25 transition-colors"
                >
                  <Ticket size={15} aria-hidden="true" />
                  {showTktForm ? 'Close form' : 'New ticket'}
                </button>
              </div>

              {showTktForm && (
                <form
                  onSubmit={(e) => void handleSubmitTicket(e)}
                  className="rounded-2xl border border-[#0FB5AE]/35 bg-surface-900 p-4 space-y-3"
                >
                  <p className="font-display text-sm font-bold text-ink">Open a private ticket</p>
                  <div className="space-y-1.5">
                    <label htmlFor="tkt-subject" className="block text-xs font-medium text-ink-mut">
                      Subject
                    </label>
                    <input
                      id="tkt-subject"
                      type="text"
                      required
                      maxLength={120}
                      value={tktSubject}
                      onChange={(e) => setTktSubject(e.target.value)}
                      placeholder="e.g. Custom .pi domain routing question"
                      className="min-h-[44px] w-full rounded-xl border border-hairline bg-surface-950 px-3 text-sm text-ink placeholder:text-ink-mut/60 focus:border-[#0FB5AE] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="tkt-body" className="block text-xs font-medium text-ink-mut">
                      Message
                    </label>
                    <textarea
                      id="tkt-body"
                      required
                      rows={4}
                      maxLength={4000}
                      value={tktBody}
                      onChange={(e) => setTktBody(e.target.value)}
                      placeholder="Share your project name or payment reference so we can help quickly."
                      className="w-full rounded-xl border border-hairline bg-surface-950 p-3 text-sm text-ink placeholder:text-ink-mut/60 focus:border-[#0FB5AE] focus:outline-none"
                    />
                  </div>
                  <Button
                    type="submit"
                    isLoading={tktSubmitting}
                    className="w-full justify-center"
                  >
                    <Send size={15} aria-hidden="true" />
                    Send private ticket
                  </Button>
                </form>
              )}

              {tktState === 'loading' && (
                <div className="space-y-3" aria-busy="true">
                  <Skeleton className="h-24 w-full rounded-2xl" />
                  <Skeleton className="h-24 w-full rounded-2xl" />
                </div>
              )}

              {tktState === 'error' && (
                <ErrorState
                  title="Could not load your tickets"
                  message="Your support history is safe. Tap retry to reload."
                  onRetry={loadTickets}
                />
              )}

              {tktState === 'ready' && tickets.length === 0 && (
                <Card className="py-8 text-center space-y-3">
                  <p className="font-display text-base font-semibold text-ink">
                    No private tickets yet
                  </p>
                  <p className="text-sm text-ink-mut">
                    Need help with a deployment, domain, or Pi payment? Open a private thread here.
                  </p>
                  <Button variant="secondary" onClick={() => setShowTktForm(true)}>
                    Open your first ticket
                  </Button>
                </Card>
              )}

              {tktState === 'ready' && tickets.length > 0 && (
                <div className="space-y-3">
                  {tickets.map((t) => {
                    const badge = ticketBadge(t.status);
                    return (
                      <Link
                        key={t.id}
                        to={'/support/' + t.id}
                        className="block rounded-2xl border border-hairline bg-surface-900 p-4 hover:border-[#0FB5AE]/50 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="font-display text-sm font-bold text-ink leading-snug">
                            {t.subject}
                          </h3>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </div>
                        <p className="mt-1.5 text-xs text-ink-mut line-clamp-2">
                          {t.messages[t.messages.length - 1]?.body || 'Open thread'}
                        </p>
                        <p className="mt-2 text-[12px] text-ink-mut/80">
                          {t.messages.length} {t.messages.length === 1 ? 'message' : 'messages'}
                        </p>
                      </Link>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  return content;
}

export default function SupportHub() {
  return <SupportHubContent />;
}
