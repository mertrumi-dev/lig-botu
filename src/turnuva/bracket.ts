// 1v1 turnuva eleme mantığı (kullanıcı isteği 2026-10-09; saf, Discord'a ve veritabanına bağımlı değil).
//   Tek eleme, tek maç (2×3 dk, beraberlik yok — Mamoball altın gol). Oyuncu sayısı 2'nin kuvveti değilse eksik kadar
//   oyuncu 1. turu "bay" geçer (rakipsiz 2. tura çıkar); baylar ağaca eşit aralıkla dağıtılır ki bay geçenler 2. turda
//   birbirine denk gelmesin. 3.lük maçı yok: yarı finalde elenen ikisi "3.-4." sayılır.
//   Sonraki turlar ağaçtan: (1, 2) eşleşmelerinin galipleri 1. eşleşmede, (3, 4)'ünkiler 2.'de … (kupa/format.ts nextRoundTies ile aynı).

import { shuffle, type Rng } from "../kupa/format.ts";

export const PLAYERS_MIN = 2;
export const PLAYERS_MAX = 256;

/** n oyuncu için ağaç boyu (2'nin kuvveti, en az 2). */
export function bracketSize(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

/** Ağaçtaki tur sayısı: 2 → 1 (yalnız final), 4 → 2, 8 → 3 … */
export function roundCount(n: number): number {
  return Math.log2(bracketSize(n));
}

export interface FirstRoundSlot {
  /** 1'den başlar; sonraki turdaki yeri ceil(slot / 2) */
  readonly slot: number;
  readonly p1: number;
  /** null → bay (p1 rakipsiz üst tura çıkar) */
  readonly p2: number | null;
}

/** Kura: oyuncular karıştırılır, baylar eşit aralıklı eşleşmelere konur. */
export function drawFirstRound(playerIds: readonly number[], rng: Rng = Math.random): FirstRoundSlot[] {
  const n = playerIds.length;
  if (n < PLAYERS_MIN) throw new Error(`Kura için en az ${PLAYERS_MIN} oyuncu gerekir`);
  if (new Set(playerIds).size !== n) throw new Error("Aynı oyuncu iki kez kurada olamaz");
  const matches = bracketSize(n) / 2;
  const byes = matches * 2 - n; // < matches, çünkü n > size / 2
  const byeSlots = new Set<number>();
  for (let k = 0; k < byes; k++) byeSlots.add(Math.floor((k * matches) / byes));
  const pool = shuffle(playerIds, rng);
  const out: FirstRoundSlot[] = [];
  for (let i = 0; i < matches; i++) {
    const p1 = pool.shift()!;
    out.push({ slot: i + 1, p1, p2: byeSlots.has(i) ? null : pool.shift()! });
  }
  return out;
}

/** Sonraki turun eşleşmeleri: galipler slot sırasıyla (1, 2) → 1, (3, 4) → 2 … */
export function nextRoundSlots(winnersBySlot: readonly number[]): FirstRoundSlot[] {
  const out: FirstRoundSlot[] = [];
  for (let i = 0; i + 1 < winnersBySlot.length; i += 2) out.push({ slot: i / 2 + 1, p1: winnersBySlot[i]!, p2: winnersBySlot[i + 1]! });
  return out;
}

/** Turun adı, o turdaki oyuncu sayısına göre: Final, Yarı Final, Çeyrek Final, Son 16, Son 32 … (saf) */
export function roundLabel(round: number, totalRounds: number): string {
  const players = 2 ** (totalRounds - round + 1);
  if (players === 2) return "Final";
  if (players === 4) return "Yarı Final";
  if (players === 8) return "Çeyrek Final";
  if (players <= 128) return `Son ${players}`;
  return `${round}. Tur`;
}

export type Placement =
  | { readonly kind: "champion" }
  | { readonly kind: "runnerUp" }
  | { readonly kind: "semi" }
  | { readonly kind: "out"; readonly round: number }
  | { readonly kind: "alive"; readonly round: number }
  | { readonly kind: "registered" };

/**
 * Oyuncunun turnuva derecesi. `lostRound`: kaybettiği maçın turu (yoksa null); `reachedRound`: oynadığı / bekleyen en ileri tur.
 */
export function placementOf(o: { finished: boolean; started: boolean; isChampion: boolean; lostRound: number | null; reachedRound: number; totalRounds: number }): Placement {
  if (!o.started) return { kind: "registered" };
  if (o.isChampion) return { kind: "champion" };
  if (o.lostRound !== null) {
    if (o.lostRound === o.totalRounds) return { kind: "runnerUp" };
    if (o.lostRound === o.totalRounds - 1) return { kind: "semi" };
    return { kind: "out", round: o.lostRound };
  }
  return o.finished ? { kind: "champion" } : { kind: "alive", round: o.reachedRound };
}

/** Derecenin kısa yazısı ("🏆 Şampiyon", "🥉 3.-4.", "Elendi · Çeyrek Final"). (saf) */
export function placementText(p: Placement, totalRounds: number): string {
  switch (p.kind) {
    case "champion":
      return "🏆 Şampiyon";
    case "runnerUp":
      return "🥈 2. (Finalist)";
    case "semi":
      return "🥉 3.-4. (Yarı Final)";
    case "out":
      return `Elendi · ${roundLabel(p.round, totalRounds)}`;
    case "alive":
      return `Devam ediyor · ${roundLabel(p.round, totalRounds)}`;
    case "registered":
      return "Başvurdu · kura bekleniyor";
  }
}

/** Görsel tablolarda emoji olmadan. (saf) */
export function placementPlain(p: Placement, totalRounds: number): string {
  return placementText(p, totalRounds).replace(/^[🏆🥈🥉]\s*/u, "");
}

/** Skor formundan gelen sayıyı okur (0-99). */
export function parseGoals(raw: string): number | null {
  const t = raw.trim();
  return /^\d{1,2}$/.test(t) ? Number.parseInt(t, 10) : null;
}

/** Skor kontrolü: beraberlik yok (altın gol). Sorun varsa kullanıcıya gösterilecek metin. (saf) */
export function scoreProblem(a: number | null, b: number | null): string | null {
  if (a === null || b === null) return "Skor 0 ile 99 arasında bir sayı olmalı.";
  if (a === b) return "1v1 turnuvada maç berabere bitemez: Mamoball'da altın golle biter. Altın golle biten skoru yaz (örn. 3-2).";
  return null;
}
