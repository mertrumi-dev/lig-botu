// Paylaşım zamanı: Mamoball'da 1 "hafta" = 1 gün. Her gün 02:00 Türkiye saati (UTC+3, yaz saati yok) sıradaki hafta paylaşılır.
// Saat sabittir; değiştirmek için yalnızca POST_HOUR_TR.

import { scheduleDeadline } from "../saat/time.ts";

const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const POST_HOUR_TR = 2;

/** Verilen andan SONRAKİ ilk 02:00 (TR). Tam o an ise bir sonraki gün. */
export function nextPostAt(from: Date): Date {
  const local = new Date(from.getTime() + TR_OFFSET_MS); // UTC alanları = TR yerel saati
  const candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), POST_HOUR_TR, 0, 0, 0) - TR_OFFSET_MS;
  return new Date(candidate > from.getTime() ? candidate : candidate + DAY_MS);
}

/** Bir sonraki paylaşım: bir gün sonra. */
export function nextPeriod(date: Date): Date {
  return new Date(date.getTime() + DAY_MS);
}

/**
 * Hafta paylaşıldığında: saat ayarlama süresi (paylaşımdan sonraki ilk 20:00) ve sıradaki paylaşım (o süreden sonraki ilk 02:00).
 * Elle "Şimdi At" ya da kaçırılmış 02:00 telafisi kadansı kaydırmaz; hafta her zaman 20:00–02:00 maç aralığını kapsar.
 */
export function weekWindow(postedAt: Date): { readonly deadline: Date; readonly next: Date } {
  const deadline = scheduleDeadline(postedAt, null);
  return { deadline, next: nextPostAt(deadline) };
}
