import { shuffle, type Rng } from "../kupa/format.ts";

export const PLAYERS_MIN = 2;
export const PLAYERS_MAX = 256;

export function bracketSize(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

export function roundCount(n: number): number {
  return Math.log2(bracketSize(n));
}

export interface FirstRoundSlot {

  readonly slot: number;
  readonly p1: number;

  readonly p2: number | null;
}

function pairUp(players: readonly number[], byePlayer: number | null): FirstRoundSlot[] {
  const rest = byePlayer === null ? players : players.filter((p) => p !== byePlayer);
  const out: FirstRoundSlot[] = [];
  for (let i = 0; i + 1 < rest.length; i += 2) out.push({ slot: out.length + 1, p1: rest[i]!, p2: rest[i + 1]! });
  if (byePlayer !== null) out.push({ slot: out.length + 1, p1: byePlayer, p2: null });
  return out;
}

export function drawFirstRound(playerIds: readonly number[], rng: Rng = Math.random): FirstRoundSlot[] {
  const n = playerIds.length;
  if (n < PLAYERS_MIN) throw new Error(`Kura için en az ${PLAYERS_MIN} oyuncu gerekir`);
  if (new Set(playerIds).size !== n) throw new Error("Aynı oyuncu iki kez kurada olamaz");
  const pool = shuffle(playerIds, rng);
  return pairUp(pool, n % 2 === 1 ? pool[n - 1]! : null);
}

export function nextRoundSlots(winnersBySlot: readonly number[], hadBye: ReadonlySet<number> = new Set()): FirstRoundSlot[] {
  if (winnersBySlot.length % 2 === 0) return pairUp(winnersBySlot, null);
  const fresh = [...winnersBySlot].reverse().find((p) => !hadBye.has(p));
  return pairUp(winnersBySlot, fresh ?? winnersBySlot[winnersBySlot.length - 1]!);
}

export const firstRoundByes = (n: number): number => n % 2;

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

export function placementPlain(p: Placement, totalRounds: number): string {
  return placementText(p, totalRounds).replace(/^[🏆🥈🥉]\s*/u, "");
}

export function parseGoals(raw: string): number | null {
  const t = raw.trim();
  return /^\d{1,2}$/.test(t) ? Number.parseInt(t, 10) : null;
}

export function scoreProblem(a: number | null, b: number | null): string | null {
  if (a === null || b === null) return "Skor 0 ile 99 arasında bir sayı olmalı.";
  if (a === b) return "1v1 turnuvada maç berabere bitemez: Mamoball'da altın golle biter. Altın golle biten skoru yaz (örn. 3-2).";
  return null;
}

