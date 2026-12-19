/**
 * .pi Domain Readiness & Organic Usage Scorecard
 *
 * Honest compliance snapshot for Pi auction winners facing the 1-year organic
 * usage rule. Technical checks and checklist items are computed from real
 * inputs. Organic counters are derived ONLY from recorded events — a project
 * with no live traffic reports zeroes and a clear empty state.
 */

export type OrganicKind = 'VISIT' | 'AUTH' | 'TRANSACTION';

export interface OrganicEvent {
  kind: OrganicKind;
  occurredAt: Date;
}

export interface BundleScanInput {
  sdkV2Present: boolean;
  appStudioAuthActive: boolean;
  cspValid: boolean;
  hasXFrameOptions: boolean;
  validationKeyServed: boolean;
}

export interface LiveHttpsInput {
  status: 'live' | 'not_live' | 'unknown';
  url: string | null;
}

export interface ReadinessInput {
  now: Date;
  customDomain: string | null;
  privacyUrl: string | null;
  termsUrl: string | null;
  domainVerified: boolean;
  smokeTestPassed: boolean;
  liveHttps: LiveHttpsInput;
  bundle: BundleScanInput;
  events: OrganicEvent[];
}

export interface ScoreItem {
  id: string;
  passed: boolean;
  label: string;
  detail: string;
}

export interface OrganicUsage {
  visits30d: number;
  visits365d: number;
  authSignIns30d: number;
  authSignIns365d: number;
  completedTransactions30d: number;
  completedTransactions365d: number;
  activeDays30d: number;
  activeDays365d: number;
  empty: boolean;
  emptyState: string;
}

export interface ReadinessScorecard {
  score: number;
  technical: ScoreItem[];
  organic: OrganicUsage;
  checklist: ScoreItem[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const EMPTY_STATE =
  'No live traffic recorded yet. Counters stay at 0 until Pi Browser visits, verified Pi Auth sign-ins, or completed Pi transactions are actually recorded.';

function inWindow(occurredAt: Date, now: Date, days: number): boolean {
  const t = occurredAt.getTime();
  return t <= now.getTime() && t > now.getTime() - days * DAY_MS;
}

function utcDayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function countKind(events: OrganicEvent[], kind: OrganicKind, now: Date, days: number): number {
  return events.filter((e) => e.kind === kind && inWindow(e.occurredAt, now, days)).length;
}

function activeDays(events: OrganicEvent[], now: Date, days: number): number {
  const keys = new Set<string>();
  for (const e of events) {
    if (inWindow(e.occurredAt, now, days)) keys.add(utcDayKey(e.occurredAt));
  }
  return keys.size;
}

function isHttpUrl(value: string | null): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function computeReadinessScorecard(input: ReadinessInput): ReadinessScorecard {
  const { now, events } = input;

  const organic: OrganicUsage = {
    visits30d: countKind(events, 'VISIT', now, 30),
    visits365d: countKind(events, 'VISIT', now, 365),
    authSignIns30d: countKind(events, 'AUTH', now, 30),
    authSignIns365d: countKind(events, 'AUTH', now, 365),
    completedTransactions30d: countKind(events, 'TRANSACTION', now, 30),
    completedTransactions365d: countKind(events, 'TRANSACTION', now, 365),
    activeDays30d: activeDays(events, now, 30),
    activeDays365d: activeDays(events, now, 365),
    empty: events.length === 0,
    emptyState: EMPTY_STATE,
  };
  if (!organic.empty) {
    organic.emptyState = '';
  }

  const cspPassed = input.bundle.cspValid && !input.bundle.hasXFrameOptions;
  const httpsPassed = input.liveHttps.status === 'live';

  const technical: ScoreItem[] = [
    {
      id: 'pi-sdk-v2',
      passed: input.bundle.sdkV2Present,
      label: 'Pi SDK v2 present',
      detail: input.bundle.sdkV2Present
        ? 'The current site bundle loads sdk.minepi.com/pi-sdk.js and calls Pi.init version 2.0.'
        : 'Pi SDK v2 was not detected on the current site bundle.',
    },
    {
      id: 'app-studio-auth',
      passed: input.bundle.appStudioAuthActive,
      label: 'Pi-only App Studio Auth active',
      detail: input.bundle.appStudioAuthActive
        ? 'Pi.authenticate (App Studio auth) is present in the bundle.'
        : 'No Pi App Studio authentication call was detected.',
    },
    {
      id: 'pi-browser-csp',
      passed: cspPassed,
      label: 'Pi Browser CSP valid, no X-Frame-Options',
      detail: cspPassed
        ? 'CSP allows the Pi SDK and PiNet framing, and X-Frame-Options is absent.'
        : input.bundle.hasXFrameOptions
          ? 'X-Frame-Options is present; Pi Browser embedding will fail.'
          : 'Pi Browser CSP / _headers is missing or incomplete.',
    },
    {
      id: 'validation-key',
      passed: input.bundle.validationKeyServed,
      label: 'validation-key.txt served',
      detail: input.bundle.validationKeyServed
        ? 'validation-key.txt is present at the site root.'
        : 'validation-key.txt is not being served.',
    },
    {
      id: 'https-live',
      passed: httpsPassed,
      label: 'HTTPS live',
      detail:
        input.liveHttps.status === 'live'
          ? `The deployment is reachable over HTTPS${input.liveHttps.url ? ` at ${input.liveHttps.url}` : ''}.`
          : input.liveHttps.status === 'unknown'
            ? 'HTTPS liveness could not be confirmed yet.'
            : 'No live HTTPS deployment is available.',
    },
  ];

  const domainLabel = input.customDomain?.trim() || null;
  const checklist: ScoreItem[] = [
    {
      id: 'domain-verification',
      passed: Boolean(domainLabel) && input.domainVerified,
      label: 'Domain verification on develop.pi',
      detail:
        domainLabel && input.domainVerified
          ? `${domainLabel} is marked verified by the owner after completing Pi's portal step.`
          : 'Mark domain verification complete after finishing it on develop.pi. Cherri cannot confirm Pi portal state on its own.',
    },
    {
      id: 'pi-browser-smoke-test',
      passed: input.smokeTestPassed,
      label: 'Pi Browser smoke test',
      detail: input.smokeTestPassed
        ? 'Owner confirmed the app opens and signs in inside Pi Browser.'
        : 'Open the live site in Pi Browser, sign in, and mark the smoke test complete.',
    },
    {
      id: 'privacy-url',
      passed: isHttpUrl(input.privacyUrl),
      label: 'Privacy policy URL',
      detail: isHttpUrl(input.privacyUrl)
        ? `Privacy URL: ${input.privacyUrl}`
        : 'Add a public privacy policy URL for the develop.pi listing.',
    },
    {
      id: 'terms-url',
      passed: isHttpUrl(input.termsUrl),
      label: 'Terms of service URL',
      detail: isHttpUrl(input.termsUrl)
        ? `Terms URL: ${input.termsUrl}`
        : 'Add a public terms of service URL for the develop.pi listing.',
    },
    {
      id: 'organic-usage-30d',
      passed: organic.activeDays30d >= 1,
      label: 'Organic usage in the last 30 days',
      detail:
        organic.activeDays30d >= 1
          ? `${organic.activeDays30d} active day${organic.activeDays30d === 1 ? '' : 's'} recorded in the last 30 days.`
          : 'No organic activity recorded in the last 30 days.',
    },
    {
      id: 'organic-usage-365d',
      passed: organic.activeDays365d >= 30,
      label: 'Organic usage across the 1-year window',
      detail:
        organic.activeDays365d >= 30
          ? `${organic.activeDays365d} active days recorded in the last 365 days.`
          : `${organic.activeDays365d} active day${organic.activeDays365d === 1 ? '' : 's'} recorded in the last 365 days. Pi's 1-year organic usage rule needs sustained real traffic — this counter never fills itself in.`,
    },
  ];

  const items = [...technical, ...checklist];
  const passed = items.filter((i) => i.passed).length;
  const score = items.length === 0 ? 0 : Math.round((passed / items.length) * 100);

  return { score, technical, organic, checklist };
}
