export type DmTarget = "kayitli" | "herkes";

export const DM_DELAY_MS = 3_000;

export function parseMessageLink(raw: string, guildId: string): { channelId: string;
messageId: string } | null {
  const m = raw.trim().match(/^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{15,22})\/(\d{15,22})\/(\d{15,22})\/?$/);
  if (!m || m[1] !== guildId) return null;
  return { channelId: m[2]!, messageId: m[3]! };
}

export const DM_STOP_CODES: readonly number[] = [40003, 20026];
export const DM_MAX_FAIL_STREAK = 20;

export type DmOutcome = "sent" | "failed" | "halt";

export function outcomeOfError(err: unknown): DmOutcome {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" && DM_STOP_CODES.includes(code) ? "halt" : "failed";
}

export interface DmRunResult {
  readonly sent: number;
  readonly failed: number;

  readonly stopped: "discord" | "streak" | null;

  readonly remaining: number;
}

export async function sendSequential(
  userIds: readonly string[],
  send: (userId: string) => Promise<DmOutcome>,
  o: {
    delayMs?: number;
    maxFailStreak?: number;
    sleep?: (ms: number) => Promise<void>;
    onProgress?: (done: number, r: DmRunResult) => void;
  } = {},
): Promise<DmRunResult> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxStreak = o.maxFailStreak ?? DM_MAX_FAIL_STREAK;
  let sent = 0;
  let failed = 0;
  let streak = 0;
  const unique = [...new Set(userIds)];
  for (const [i, id] of unique.entries()) {
    if (i > 0) await sleep(o.delayMs ?? DM_DELAY_MS);
    const outcome = await send(id).catch(outcomeOfError);
    if (outcome === "halt") return { sent, failed, stopped: "discord", remaining: unique.length - i };
    if (outcome === "sent") {
      sent += 1;
      streak = 0;
    } else {
      failed += 1;
      streak += 1;
    }
    const remaining = unique.length - i - 1;
    o.onProgress?.(i + 1, { sent, failed, stopped: null, remaining });
    if (streak >= maxStreak && remaining > 0) return { sent, failed, stopped: "streak", remaining };
  }
  return { sent, failed, stopped: null, remaining: 0 };
}

export function progressText(done: number, total: number, r: Pick<DmRunResult, "sent" | "failed">, elapsedMs: number): string {
  const base = `${done}/${total} · ✅ ${r.sent} · ❌ ${r.failed}`;
  if (done <= 0 || done >= total) return base;
  const leftMin = Math.max(1, Math.ceil(((elapsedMs / done) * (total - done)) / 60_000));
  return `${base} · kalan ~${leftMin} dk`;
}

export function estimateMinutes(count: number, delayMs = DM_DELAY_MS): number {
  return Math.max(1, Math.ceil((count * delayMs) / 60_000));
}

export const DUYURU_DM_ACTIVE = false;

export const runningGuilds = new Set<string>();

