const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const PROPOSALS_PER_TEAM = 3;
export const TIME_STEP_MIN = 15;

export const TIME_SPAN_MIN = 6 * 60;
export const DEADLINE_HOUR_TR = 20;
export const EXTEND_WITHIN_MS = 30 * MINUTE_MS;
export const EXTEND_BY_MS = 30 * MINUTE_MS;

export const NOSHOW_WAIT_MS = 10 * MINUTE_MS;

export const NOSHOW_WAIT_MIN = NOSHOW_WAIT_MS / MINUTE_MS;

export const POSTPONE_REQUEST_TTL_MS = 60 * MINUTE_MS;

export const TIME_OPTIONS: readonly number[] = Array.from({ length: TIME_SPAN_MIN / TIME_STEP_MIN + 1 }, (_, i) => i * TIME_STEP_MIN);

export function formatTime(min: number): string {
  const total = DEADLINE_HOUR_TR * 60 + min;
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function parseTimeOption(raw: string | undefined): number | null {
  const n = Number.parseInt(raw ?? "", 10);
  return TIME_OPTIONS.includes(n) ? n : null;
}

export function middleTime(a: number, b: number): number {
  return Math.floor((a + b) / 2 / TIME_STEP_MIN) * TIME_STEP_MIN;
}

export function scheduleDeadline(postedAt: Date, nextPostAt: Date | null): Date {
  const local = new Date(postedAt.getTime() + TR_OFFSET_MS);
  let candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), DEADLINE_HOUR_TR, 0, 0, 0) - TR_OFFSET_MS;
  if (candidate <= postedAt.getTime()) candidate += DAY_MS;
  if (nextPostAt && nextPostAt.getTime() < candidate) candidate = nextPostAt.getTime();
  return new Date(candidate);
}

export function kickoffAt(deadlineAt: string, timeMin: number): Date {
  const deadline = new Date(deadlineAt);
  const local = new Date(deadline.getTime() + TR_OFFSET_MS);
  const base = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), DEADLINE_HOUR_TR, 0, 0, 0) - TR_OFFSET_MS;
  return new Date(base + timeMin * MINUTE_MS);
}

export type Settlement =
  | { readonly kind: "expired" }
  | { readonly kind: "forfeit"; readonly loserTeamId: number }
  | { readonly kind: "auto"; readonly timeMin: number };

export function decideSettlement(proposals: ReadonlyArray<{ teamId: number; timeMin: number }>, homeTeamId: number, awayTeamId: number): Settlement {
  const first = (teamId: number) => proposals.find((p) => p.teamId === teamId);
  const home = first(homeTeamId);
  const away = first(awayTeamId);
  if (home && away) return { kind: "auto", timeMin: middleTime(home.timeMin, away.timeMin) };
  if (home) return { kind: "forfeit", loserTeamId: awayTeamId };
  if (away) return { kind: "forfeit", loserTeamId: homeTeamId };
  return { kind: "expired" };
}

