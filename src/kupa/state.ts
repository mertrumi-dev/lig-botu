// Kupanın o anki durumu veritabanından hesaplanır (saklanmaz): grup tabloları, güncel eleme turu, eşleşmelerin toplam skoru
// ve galibi, turun bitip bitmediği. Panel, görseller ve akış aynı hesabı kullanır.

import { cupGroups, findCupById, findCupMatchById, isDecided, listCupMatches, type Cup, type CupMatch } from "../db/cups.ts";
import { findReportByMatch } from "../db/reports.ts";
import type { Database } from "../db/index.ts";
import { findApplicationById } from "../db/teams.ts";
import {
  firstKnockoutStage,
  goldenGoalProblem,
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
    unreported: m.unreported,
    groupNo: m.groupNo ?? 0,
  }));
  return groupStandings(groups, matches, teamNames(db, [...groups.values()].flat()));
}

export function totalMatchdays(cup: Cup): number {
  return cup.format ? matchdayCount(cup.format.groupSize, cup.format.groupLegs) : 0;
}

export function groupStageDone(db: Database, cup: Cup): boolean {
  const ms = listCupMatches(db, cup.id, "group");
  return ms.length > 0 && ms.every(isDecided);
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
          legs.map((l) => ({ leg: l.leg, home: l.homeTeamId, away: l.awayTeamId, homeScore: l.homeScore, awayScore: l.awayScore, decidedWinner: l.decidedWinner })),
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
 * Turu geçeni yetkilinin seçeceği eşleşmeler: güncel turda bitip toplamı eşit kalanlar. Skor formu bitirici maçta eşitliği
 * kabul etmediğinden (altın gol) bu yalnızca o maç bildirilmeden 0-0 kapanınca ya da hükmen toplamı eşitleyince olur. Seçilmiş olanlar da döner (değiştirilebilir).
 */
export function undecidedTies(db: Database, cup: Cup): TieView[] {
  if (cup.status !== "knockout") return [];
  const round = currentRound(db, cup);
  if (!round) return [];
  return round.ties.filter((t) => t.outcome.complete && t.outcome.needsDecision);
}

/**
 * Bildirilen / düzeltilen skor kupa elemesinin bitirici maçında toplamı eşitliyor mu (altın gol kuralı)? Lig ya da grup maçı ya da
 * diğer ayağın skoru henüz bilinmiyorsa null. Rövanşlı turda bitirici maç rövanştır; 1. maç onay bekliyorsa bildirilen skoru sayılır.
 * 1. maç kopma kararıyla (Tekrar Oynatılsın) rövanş gününe ya da sonrasına kaydıysa eşleşmeyi o bitirebilir: rövanşın bildirilmiş
 * skoru (onaylı ya da onay bekleyen) varsa 1. maç da toplamı eşitleyemez. Rövanş hükmen ya da bildirilmeyip 0-0 bittiyse 1. maça
 * kontrol yok (eşitlikte yetkili turu geçeni seçer); normal sırada 1. maç eskisi gibi kontrol edilmez.
 */
export function cupGoldenGoalProblem(db: Database, matchId: number, homeScore: number, awayScore: number): string | null {
  const m = findCupMatchById(db, matchId);
  if (!m || m.stage === "group") return null;
  if (legsOf(m.stage) === 1) return goldenGoalProblem(m.homeTeamId, homeScore, awayScore, null);
  const other = listCupMatches(db, m.cupId, m.stage).find((x) => x.tieNo === m.tieNo && x.leg !== m.leg);
  if (!other) return null;
  if (m.leg === 1) {
    if (m.playRound < other.playRound || other.status === "forfeit" || other.unreported) return null;
    const r = findReportByMatch(db, other.id);
    return r ? goldenGoalProblem(m.homeTeamId, homeScore, awayScore, { home: other.homeTeamId, homeScore: r.homeScore, awayScore: r.awayScore }) : null;
  }
  let earlier = { home: other.homeTeamId, homeScore: other.homeScore, awayScore: other.awayScore };
  if (earlier.homeScore === null) {
    const r = findReportByMatch(db, other.id);
    if (r && r.status === "pending") earlier = { home: other.homeTeamId, homeScore: r.homeScore, awayScore: r.awayScore };
  }
  return goldenGoalProblem(m.homeTeamId, homeScore, awayScore, earlier);
}

/**
 * Maç kupanın kapanmış bir aşamasında mı? Grup maçı eleme kurası çekilince, eleme maçı sonraki tur açılınca ya da kupa bitince
 * kilitlenir: sonucu artık geri alınamaz, itiraz edilemez (turu geçenler ve çekilmiş eşleşmeler değişmesin). Kupa maçı değilse false.
 */
export function cupStageClosed(db: Database, matchId: number): boolean {
  const m = findCupMatchById(db, matchId);
  if (!m) return false;
  const cup = findCupById(db, m.cupId);
  if (!cup) return false;
  if (m.stage === "group") return cup.status !== "group";
  return cup.status !== "knockout" || currentRound(db, cup)?.stage !== m.stage;
}
