const TR_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const POST_HOUR_TR = 2;

export function nextPostAt(from: Date): Date {
  const local = new Date(from.getTime() + TR_OFFSET_MS);
  const candidate = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), POST_HOUR_TR, 0, 0, 0) - TR_OFFSET_MS;
  return new Date(candidate > from.getTime() ? candidate : candidate + DAY_MS);
}

export function nextPeriod(date: Date): Date {
  return new Date(date.getTime() + DAY_MS);
}

