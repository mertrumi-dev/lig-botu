// Duyuruyu DM ile iletme (kullanıcı isteği 2026-10-09: "duyuruya atılan şeyi oyunculara DM'den iletsin").
// Kanaldaki mesaj, Discord'un "ilet" (forward) özelliğiyle kişilere gönderilir: görsel/embed aynen gider, kaynağı görünür.
// Discord toplu DM'i spam sayabildiği için yavaş gönderilir (DM_DELAY_MS); aynı anda sunucu başına tek gönderim çalışır.
// Gönderim belleğe bağlıdır: bot yeniden başlarsa yarıda kalır (özet log kanalına düşmez); kaldığı yerden sürmez.

/** Hedef: veritabanındaki kayıtlı oyuncular ya da sunucudaki bütün (bot olmayan) üyeler. */
export type DmTarget = "kayitli" | "herkes";

/** İki DM arası bekleme. */
export const DM_DELAY_MS = 3_000;

/** "https://discord.com/channels/<sunucu>/<kanal>/<mesaj>" → kanal + mesaj. Sunucu farklıysa null. (saf) */
export function parseMessageLink(raw: string, guildId: string): { channelId: string; messageId: string } | null {
  const m = raw.trim().match(/^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{15,22})\/(\d{15,22})\/(\d{15,22})\/?$/);
  if (!m || m[1] !== guildId) return null;
  return { channelId: m[2]!, messageId: m[3]! };
}

export interface DmRunResult {
  readonly sent: number;
  readonly failed: number;
}

/**
 * Kişilere sırayla gönderir; her biri arasında `delayMs` bekler. Bir kişiye gitmezse (DM kapalı vb.) sayılır ve geçilir.
 * `send` true dönerse gönderildi. (Discord'dan bağımsız; test edilebilir)
 */
export async function sendSequential(
  userIds: readonly string[],
  send: (userId: string) => Promise<boolean>,
  o: { delayMs?: number; sleep?: (ms: number) => Promise<void>; onProgress?: (done: number, r: DmRunResult) => void } = {},
): Promise<DmRunResult> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let sent = 0;
  let failed = 0;
  const unique = [...new Set(userIds)];
  for (const [i, id] of unique.entries()) {
    if (i > 0) await sleep(o.delayMs ?? DM_DELAY_MS);
    if (await send(id).catch(() => false)) sent += 1;
    else failed += 1;
    o.onProgress?.(i + 1, { sent, failed });
  }
  return { sent, failed };
}

/** Süre tahmini (dakika, yukarı yuvarlanır). (saf) */
export function estimateMinutes(count: number, delayMs = DM_DELAY_MS): number {
  return Math.max(1, Math.ceil((count * delayMs) / 60_000));
}

/** Sunucu başına çalışan gönderim (aynı anda ikincisi başlatılmaz). */
export const runningGuilds = new Set<string>();
