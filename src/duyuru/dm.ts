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

/**
 * Emniyet freni (kullanıcı isteği 2026-10-09): Discord "çok hızlı DM açıyorsun" (40003) ya da "spam sistemi işaretledi" (20026)
 * derse, ya da arka arkaya bu kadar kişiye gitmezse gönderim durur. Çok sayıda başarısız DM denemesi spam işareti sayılabiliyor.
 */
export const DM_STOP_CODES: readonly number[] = [40003, 20026];
export const DM_MAX_FAIL_STREAK = 20;

/** Bir kişiye gönderimin sonucu: gitti / gitmedi (DM kapalı vb.) / Discord uyardı, dur. */
export type DmOutcome = "sent" | "failed" | "halt";

/** Discord hatasını sonuca çevirir: durdurma kodlarından biriyse "halt", değilse "failed". (saf) */
export function outcomeOfError(err: unknown): DmOutcome {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" && DM_STOP_CODES.includes(code) ? "halt" : "failed";
}

export interface DmRunResult {
  readonly sent: number;
  readonly failed: number;
  /** Fren devreye girdiyse sebebi: Discord uyarısı ya da arka arkaya başarısızlık. Normal bittiyse null. */
  readonly stopped: "discord" | "streak" | null;
  /** Hiç denenmeden kalan kişi sayısı */
  readonly remaining: number;
}

/**
 * Kişilere sırayla gönderir; her biri arasında `delayMs` bekler. Bir kişiye gitmezse (DM kapalı vb.) sayılır ve geçilir;
 * `send` "halt" dönerse ya da arka arkaya `maxFailStreak` kişiye gitmezse durur. (Discord'dan bağımsız; test edilebilir)
 */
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

/**
 * İlerleme satırı: "36/511 · ✅ 33 · ❌ 3 · kalan ~120 dk". Kalan süre o ana kadarki gerçek hızdan hesaplanır
 * (Discord DM açmayı yavaşlatınca 3 sn'lik tahmin tutmuyor). (saf)
 */
export function progressText(done: number, total: number, r: Pick<DmRunResult, "sent" | "failed">, elapsedMs: number): string {
  const base = `${done}/${total} · ✅ ${r.sent} · ❌ ${r.failed}`;
  if (done <= 0 || done >= total) return base;
  const leftMin = Math.max(1, Math.ceil(((elapsedMs / done) * (total - done)) / 60_000));
  return `${base} · kalan ~${leftMin} dk`;
}

/** Süre tahmini (dakika, yukarı yuvarlanır). (saf) */
export function estimateMinutes(count: number, delayMs = DM_DELAY_MS): number {
  return Math.max(1, Math.ceil((count * delayMs) / 60_000));
}

/**
 * Toplu DM kapalı (kullanıcı kararı 2026-10-09 "mesaj olayını komple durdur"): /duyuru-dm kaydedilmez, eski önizlemelerdeki
 * "Evet, gönder" butonu gönderim başlatmaz. Kod silinmedi; açmak için true yap.
 */
export const DUYURU_DM_ACTIVE = false;

/** Sunucu başına çalışan gönderim (aynı anda ikincisi başlatılmaz). */
export const runningGuilds = new Set<string>();
