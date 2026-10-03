// Kupanın o anki durumu veritabanından hesaplanır (saklanmaz): grup tabloları, güncel eleme turu, eşleşmelerin toplam skoru
// ve galibi, turun bitip bitmediği. Panel, görseller ve akış aynı hesabı kullanır.

import { cupGroups, listCupMatches, type Cup, type CupMatch } from "../db/cups.ts";
import type { Database } from "../db/index.ts";
import { findApplicationById } from "../db/teams.ts";
import {
  firstKnockoutStage,
  groupStandings,
  legsOf,
  matchdayCount,
  nextStage,
  qualifiers,
  tieOutcome,
  type GroupStanding,
  type KnockoutStage,
  type Qualifier,
  type TieOutcome,
} from "./format.ts";

export function teamNames(db: Database, ids: Iterable<number>): Map<number, string> {
  const out = new Map<number, string>();
  for (const id of ids) out.set(id, findApplicationById(db, id)?.name ?? `#${id}`);
  return out;
}

export function cupGroupStandings(db: Database, cup: Cup): GroupStanding[] {
  const groups = cupGroups(db, cup.id);
  const matches = listCupMatches(db, cup.id, "group").map((m) => ({
    home: m.homeTeamId,
    away: m.awayTeamId,
    homeScore: m.homeScore,
    awayScore: m.awayScore,
    status: m.status,
    groupNo: m.groupNo ?? 0,
  }));
  return groupStandings(groups, matches, teamNames(db, [...groups.values()].flat()));
}

export function totalMatchdays(cup: Cup): number {
  return cup.format ? matchdayCount(cup.format.groupSize, cup.format.groupLegs) : 0;
}

export function groupStageDone(db: Database, cup: Cup): boolean {
  const ms = listCupMatches(db, cup.id, "group");
  return ms.length > 0 && ms.every((m) => m.status === "played");
}

export function cupQualifiers(db: Database, cup: Cup): Qualifier[] {
  if (!cup.format) return [];
  const st = cupGroupStandings(db, cup);
  return qualifiers(st, cup.format, teamNames(db, st.flatMap((g) => g.rows.map((r) => r.teamId))));
}

export interface TieView {
  readonly stage: KnockoutStage;
  readonly tieNo: number;
  /** 1. maçın ev sahibi */
  readonly first: number;
  readonly second: number;
  readonly legs: readonly CupMatch[];
  readonly outcome: TieOutcome;
}

const KO_ORDER: readonly KnockoutStage[] = ["r16", "qf", "sf", "final"];

/** Açılmış eleme turları, sırayla, eşleşmeleriyle. */
export function knockoutRounds(db: Database, cup: Cup): Array<{ stage: KnockoutStage; ties: TieView[] }> {
  const out: Array<{ stage: KnockoutStage; ties: TieView[] }> = [];
  for (const stage of KO_ORDER) {
    const ms = listCupMatches(db, cup.id, stage);
    if (ms.length === 0) continue;
    const byTie = new Map<number, CupMatch[]>();
    for (const m of ms) byTie.set(m.tieNo ?? 0, [...(byTie.get(m.tieNo ?? 0) ?? []), m]);
    const ties = [...byTie]
      .sort((a, b) => a[0] - b[0])
      .map(([tieNo, legs]) => {
        legs.sort((a, b) => a.leg - b.leg);
        const first = legs[0]!.homeTeamId;
        const second = legs[0]!.awayTeamId;
        const outcome = tieOutcome(
          first,
          second,
          legs.map((l) => ({ leg: l.leg, home: l.homeTeamId, away: l.awayTeamId, homeScore: l.homeScore, awayScore: l.awayScore, penHome: l.penHome, penAway: l.penAway })),
          legsOf(stage),
        );
        return { stage, tieNo, first, second, legs, outcome };
      });
    out.push({ stage, ties });
  }
  return out;
}

/** Güncel eleme turu (en son açılan); yoksa null. */
export function currentRound(db: Database, cup: Cup): { stage: KnockoutStage; ties: TieView[] } | null {
  return knockoutRounds(db, cup).at(-1) ?? null;
}

/** Turdaki tüm eşleşmeler bitti ve galipleri belli mi? */
export const roundDone = (round: { ties: readonly TieView[] }) => round.ties.length > 0 && round.ties.every((t) => t.outcome.winner !== null);

/** Kupanın ilk eleme turu (formattan). */
export const firstStageOf = (cup: Cup): KnockoutStage | null => (cup.format ? firstKnockoutStage(cup.format) : null);

/** Bu turdan sonra açılacak tur; final ise null. */
export const stageAfter = (s: KnockoutStage) => nextStage(s);

/**
 * Yetkilinin şu an sonuç girebileceği maçlar: grup aşamasında güncel maç gününe kadar olanlar, elemede güncel turun maçları.
 * Önce oynanmamışlar. Bir önceki tura dönülmez (sonraki tur açıldıysa o turun sonucu kilitlidir).
 */
export function editableMatches(db: Database, cup: Cup): CupMatch[] {
  let ms: CupMatch[] = [];
  if (cup.status === "group") ms = listCupMatches(db, cup.id, "group").filter((m) => (m.matchday ?? 0) <= cup.currentMatchday);
  else if (cup.status === "knockout") {
    const round = currentRound(db, cup);
    ms = round ? round.ties.flatMap((t) => t.legs) : [];
  }
  return [...ms.filter((m) => m.status !== "played"), ...ms.filter((m) => m.status === "played").reverse()];
}
