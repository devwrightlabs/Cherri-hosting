/**
 * Fail-closed Pi App Invite Rewards share banner helpers (Vetter Dec 26 spec,
 * verified Dec 23 Pi App Invite Rewards rules).
 *
 * The rewards copy is shown ONLY when this app is confirmed listed in Pi's
 * Ecosystem directory with the "1 Pi" badge, signalled by
 * VITE_PI_INVITE_REWARDS_ELIGIBLE === 'true' (or an explicit server flag).
 * Anything else — missing, empty, 'TRUE', '1', 'yes' — stays ineligible.
 */

export const PI_INVITE_REWARDS_COPY =
  "Look for the 1 Pi Invite Rewards badge in Pi Browser's Share drawer, while rewards last";

export const PI_SHARE_COPIED_TOAST = 'Link copied to share in Pi Browser';

export const PI_SHARE_TITLE = 'Share via Pi Browser';

/** Strict parse: only boolean true or the exact string 'true' is eligible. */
export function parseInviteRewardsFlag(value: unknown): boolean {
  return value === true || value === 'true';
}

function readViteFlag(): unknown {
  try {
    const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    return env?.VITE_PI_INVITE_REWARDS_ELIGIBLE;
  } catch {
    return undefined;
  }
}

/**
 * Resolve eligibility. An explicit override (e.g. a server flag) wins when
 * provided; otherwise the build-time Vite flag is read. Defaults to false.
 */
export function isPiInviteRewardsEligible(override?: unknown, viteFlag: unknown = readViteFlag()): boolean {
  if (override !== undefined && override !== null) return parseInviteRewardsFlag(override);
  return parseInviteRewardsFlag(viteFlag);
}

/** Copy shown in the banner body for a given eligibility. */
export function piShareBannerBody(eligible: boolean): string {
  return eligible
    ? PI_INVITE_REWARDS_COPY
    : 'Send your Cherri Hosting link to other Pioneers straight from Pi Browser.';
}

/** True when the rendered copy would promise the invite reward. */
export function mentionsInviteReward(text: string): boolean {
  return /1\s*Pi\s*Invite\s*Rewards/i.test(text);
}
