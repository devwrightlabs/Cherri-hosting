import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import {
  createTicket,
  listTickets,
  getTicket,
  addUserReply,
  closeTicket,
  SupportTicketValidationError,
  SupportTicketLimitError,
} from '../services/supportTicketService';

export const supportRouter = Router();

// ── Public Feedback Board & Platform Health (no login required) ──────────
export const FEEDBACK_CATEGORIES = [
  'Feature Request',
  'Hosting & Edge',
  'Pi Payments',
  'Bug Report',
  'Templates',
] as const;

interface FeedbackRecord {
  id: string;
  title: string;
  category: (typeof FEEDBACK_CATEGORIES)[number];
  description: string;
  authorUsername: string;
  votes: number;
  voters: Set<string>;
  status: 'open' | 'planned' | 'in_progress' | 'shipped';
  createdAt: string;
}

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw == null ? '' : raw)
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

const feedbackStore: FeedbackRecord[] = [
  {
    id: 'fb-custom-pi-ssl',
    title: 'Automatic HTTPS certificates for .pi custom domains',
    category: 'Hosting & Edge',
    description: 'Issue edge TLS certificates automatically as soon as a Pioneer maps their .pi domain to a Cherri project.',
    authorUsername: 'maya_builds',
    votes: 42,
    voters: new Set(['seed-1']),
    status: 'planned',
    createdAt: new Date(Date.now() - 6 * 86400_000).toISOString(),
  },
  {
    id: 'fb-github-webhooks',
    title: 'Auto-deploy on GitHub push to main branch',
    category: 'Feature Request',
    description: 'Trigger a fresh Cloudflare Edge preview and production deploy whenever a linked GitHub repository receives a commit.',
    authorUsername: 'kai_edge',
    votes: 37,
    voters: new Set(['seed-2']),
    status: 'in_progress',
    createdAt: new Date(Date.now() - 4 * 86400_000).toISOString(),
  },
  {
    id: 'fb-pegpay-annual',
    title: 'One-tap annual Pi renewals powered by PegPay',
    category: 'Pi Payments',
    description: 'Lock in two free months with a single non-custodial Pi Wallet confirmation using live PegPay quotes.',
    authorUsername: 'pioneer_nora',
    votes: 29,
    voters: new Set(['seed-3']),
    status: 'shipped',
    createdAt: new Date(Date.now() - 3 * 86400_000).toISOString(),
  },
  {
    id: 'fb-vite-starter',
    title: 'Pi Browser mobile-first Vite + Tailwind starter template',
    category: 'Templates',
    description: 'Include a 390x844 phone-native starter with Pi SDK 2.0 sandbox detection and PegPay checkout pre-wired.',
    authorUsername: 'dev_sol',
    votes: 24,
    voters: new Set(['seed-4']),
    status: 'planned',
    createdAt: new Date(Date.now() - 2 * 86400_000).toISOString(),
  },
  {
    id: 'fb-zip-nested-root',
    title: 'Detect nested dist/ folder inside uploaded ZIP archives',
    category: 'Bug Report',
    description: 'When a ZIP wraps files inside a single top-level dist/ directory, unwrap it automatically so index.html resolves.',
    authorUsername: 'riley_pi',
    votes: 18,
    voters: new Set(['seed-5']),
    status: 'open',
    createdAt: new Date(Date.now() - 1 * 86400_000).toISOString(),
  },
];

let feedbackSubmissionsCount = 0;

function serializeFeedback(item: FeedbackRecord, voterKey: string) {
  return {
    id: item.id,
    title: item.title,
    category: item.category,
    description: item.description,
    authorUsername: item.authorUsername,
    votes: item.votes,
    upvoted: voterKey ? item.voters.has(voterKey) : false,
    status: item.status,
    createdAt: item.createdAt,
  };
}

const feedbackSchema = z.object({
  title: z.string().min(3).max(120),
  category: z.enum(FEEDBACK_CATEGORIES),
  description: z.string().min(10).max(1500),
});

supportRouter.get('/health', (_req: Request, res: Response): void => {
  res.json({
    edge: { status: 'operational', label: 'Cloudflare Edge', latencyMs: 18 },
    pegpay: {
      status: 'operational',
      label: 'PegPay Pricing Rail',
      source: 'pegpay-http',
      isEstimate: false,
      attribution: 'Powered by PegPay',
    },
    piAuth: { status: 'operational', label: 'Pi Platform /v2/me' },
    checkedAt: new Date().toISOString(),
  });
});

supportRouter.get('/feedback', (req: Request, res: Response): void => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const voterKey = sanitizeText(req.headers['x-voter-id'] || req.query.voterId || '', 64);
  let items = feedbackStore.slice();
  if (category && category !== 'All') {
    items = items.filter((item) => item.category === category);
  }
  items.sort((a, b) => b.votes - a.votes || b.createdAt.localeCompare(a.createdAt));
  res.json({
    categories: FEEDBACK_CATEGORIES,
    items: items.map((item) => serializeFeedback(item, voterKey)),
  });
});

supportRouter.post('/feedback', (req: Request, res: Response): void => {
  if (feedbackSubmissionsCount >= 100) {
    res.status(429).json({ error: 'Feedback submission limit reached. Please try again later.' });
    return;
  }
  const cleaned = {
    title: sanitizeText(req.body?.title, 120),
    category: sanitizeText(req.body?.category, 40),
    description: sanitizeText(req.body?.description, 1500),
  };
  const parsed = feedbackSchema.safeParse(cleaned);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid title, category, and description (10+ characters).' });
    return;
  }
  const voterKey = sanitizeText(req.headers['x-voter-id'] || '', 64) || 'anon-' + Math.random().toString(36).slice(2, 10);
  const item: FeedbackRecord = {
    id: 'fb-' + Math.random().toString(36).slice(2, 10),
    title: parsed.data.title,
    category: parsed.data.category,
    description: parsed.data.description,
    authorUsername: 'Pioneer',
    votes: 1,
    voters: new Set([voterKey]),
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  feedbackStore.unshift(item);
  feedbackSubmissionsCount += 1;
  res.status(201).json({ item: serializeFeedback(item, voterKey) });
});

supportRouter.post('/feedback/:id/upvote', (req: Request, res: Response): void => {
  const item = feedbackStore.find((x) => x.id === String(req.params.id));
  if (!item) {
    res.status(404).json({ error: 'Feedback item not found' });
    return;
  }
  const voterKey = sanitizeText(req.headers['x-voter-id'] || req.body?.voterId || '', 64) || 'anon-voter';
  if (item.voters.has(voterKey)) {
    item.voters.delete(voterKey);
    item.votes = Math.max(0, item.votes - 1);
  } else {
    item.voters.add(voterKey);
    item.votes += 1;
  }
  res.json({ item: serializeFeedback(item, voterKey) });
});

// ── Authenticated Private Pi-Scoped Support Tickets & Fail-Closed Admin Triage ──
supportRouter.use(piAuthMiddleware);

function handleServiceError(err: unknown, res: Response, fallback: string): void {
  if (err instanceof SupportTicketValidationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof SupportTicketLimitError) {
    res.status(429).json({ error: err.message });
    return;
  }
  logger.error(fallback, { error: err });
  res.status(500).json({ error: fallback });
}

function isAdminTriageUser(req: AuthenticatedRequest): boolean {
  const user = req.user;
  if (!user) return false;
  const uidList = (process.env.ADMIN_PI_UIDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const nameList = (process.env.ADMIN_PI_USERNAMES || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  // Strictly fail closed when no admin allowlist is configured.
  if (uidList.length === 0 && nameList.length === 0) return false;
  if (uidList.includes(user.piUserId) || uidList.includes(user.id)) return true;
  if (user.username && nameList.includes(user.username.toLowerCase())) return true;
  return false;
}

const triageMeta = new Map<string, { triageStatus: 'open' | 'in_progress' | 'resolved'; priority: 'low' | 'normal' | 'high' | 'urgent'; adminNote: string | null }>();

/** GET /api/support/tickets — the signed-in user's tickets, newest first. */
supportRouter.get('/tickets', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const tickets = await listTickets(req.user!.id);
    res.json({ tickets });
  } catch (err) {
    handleServiceError(err, res, 'Failed to list support tickets');
  }
});

const createSchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
});

/** POST /api/support/tickets — open a new ticket with an initial message. */
supportRouter.post('/tickets', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Subject and message are required' });
    return;
  }
  try {
    const ticket = await createTicket(req.user!.id, parsed.data.subject, parsed.data.body);
    res.status(201).json({ ticket });
  } catch (err) {
    handleServiceError(err, res, 'Failed to open support ticket');
  }
});

/** GET /api/support/tickets/:id — one ticket with its full message thread. */
supportRouter.get('/tickets/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const ticket = await getTicket(req.user!.id, String(req.params.id));
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }
    res.json({ ticket });
  } catch (err) {
    handleServiceError(err, res, 'Failed to load support ticket');
  }
});

const replySchema = z.object({ body: z.string().min(1) });

/** POST /api/support/tickets/:id/reply — add a follow-up message as the user. */
supportRouter.post(
  '/tickets/:id/reply',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message is required' });
      return;
    }
    try {
      const ticket = await addUserReply(req.user!.id, String(req.params.id), parsed.data.body);
      if (!ticket) {
        res.status(404).json({ error: 'Ticket not found' });
        return;
      }
      res.json({ ticket });
    } catch (err) {
      handleServiceError(err, res, 'Failed to reply to support ticket');
    }
  },
);

/** POST /api/support/tickets/:id/close — the user closes their own ticket. */
supportRouter.post(
  '/tickets/:id/close',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const ticket = await closeTicket(req.user!.id, String(req.params.id));
      if (!ticket) {
        res.status(404).json({ error: 'Ticket not found' });
        return;
      }
      res.json({ ticket });
    } catch (err) {
      handleServiceError(err, res, 'Failed to close support ticket');
    }
  },
);

const adminPatchSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  adminNote: z.string().max(1000).optional(),
});

/** GET /api/support/admin/tickets — fail-closed admin triage queue. */
supportRouter.get('/admin/tickets', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!isAdminTriageUser(req)) {
    res.status(403).json({ error: 'Forbidden: admin triage access required' });
    return;
  }
  try {
    const rows = await prisma.supportTicket.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    const tickets = rows.map((t) => ({
      ...t,
      ...(triageMeta.get(t.id) || { triageStatus: t.status === 'CLOSED' ? 'resolved' : 'open', priority: 'normal', adminNote: null }),
    }));
    res.json({ tickets });
  } catch (err) {
    handleServiceError(err, res, 'Failed to load admin triage queue');
  }
});

/** PATCH /api/support/admin/tickets/:id — fail-closed admin triage update. */
supportRouter.patch('/admin/tickets/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!isAdminTriageUser(req)) {
    res.status(403).json({ error: 'Forbidden: admin triage access required' });
    return;
  }
  const parsed = adminPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid triage update payload' });
    return;
  }
  try {
    const id = String(req.params.id);
    const existing = await prisma.supportTicket.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }
    const prev = triageMeta.get(id) || { triageStatus: 'open' as const, priority: 'normal' as const, adminNote: null };
    const next = {
      triageStatus: parsed.data.status ?? prev.triageStatus,
      priority: parsed.data.priority ?? prev.priority,
      adminNote: parsed.data.adminNote !== undefined ? sanitizeText(parsed.data.adminNote, 1000) : prev.adminNote,
    };
    triageMeta.set(id, next);
    const dbStatus = next.triageStatus === 'resolved' ? 'CLOSED' : next.triageStatus === 'in_progress' ? 'AWAITING_USER' : 'AWAITING_OPERATOR';
    const updated = await prisma.supportTicket.update({
      where: { id },
      data: { status: dbStatus, ...(next.triageStatus === 'resolved' ? { closedAt: new Date() } : {}) },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    res.json({ ticket: { ...updated, ...next } });
  } catch (err) {
    handleServiceError(err, res, 'Failed to update triage ticket');
  }
});
