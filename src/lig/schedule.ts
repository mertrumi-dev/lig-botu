// Haftalık paylaşım zamanı: her Pazartesi 02:00 Türkiye saati (UTC+3, yaz saati yok).
// Gün ve saat sabittir; değiştirmek için yalnızca aşağıdaki iki sabit.

const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** 0 = Pazar … 1 = Pazartesi … 6 = Cumartesi */
export const POST_WEEKDAY = 1;
export const POST_HOUR_TR = 2;

/** Verilen andan SONRAKİ ilk Pazartesi 02:00 (TR). Tam o an ise bir sonraki hafta. */
export function nextWeeklyPostAt(from: Date): Date {
  const local = new Date(from.getTime() + TR_OFFSET_MS); // UTC alanları = TR yerel saati
  const daysAhead = (POST_WEEKDAY - local.getUTCDay() + 7) % 7;
  const candidate =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysAhead, POST_HOUR_TR, 0, 0, 0) - TR_OFFSET_MS;
  return new Date(candidate > from.getTime() ? candidate : candidate + WEEK_MS);
}

export function addWeek(date: Date): Date {
  return new Date(date.getTime() + WEEK_MS);
}
