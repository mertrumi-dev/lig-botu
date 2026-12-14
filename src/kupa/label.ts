import type { Database } from "../db/index.ts";
import { STAGE_LABEL, legsOf, type CupStage } from "./format.ts";

const upper = (t: string) => t.toLocaleUpperCase("tr-TR");

export function cupRoundText(db: Database, leagueId: number, round: number): string | null {
  const row = db
    .prepare("SELECT i.stage, i.leg FROM matches m JOIN cup_match_info i ON i.match_id = m.id WHERE m.league_id = ? AND m.round = ? LIMIT 1")
    .get(leagueId, round) as { stage: CupStage; leg: number } | undefined;
  if (!row) return null;
  if (row.stage === "group") return `Grup · ${round}. maç günü`;
  if (legsOf(row.stage) === 1) return STAGE_LABEL[row.stage];
  return `${STAGE_LABEL[row.stage]} · ${row.leg === 1 ? "1. maç" : "rövanş"}`;
}

export function cupRoundLabel(db: Database, leagueId: number, round: number): string | null {
  const t = cupRoundText(db, leagueId, round);
  return t === null ? null : upper(t);
}

export function roundChip(db: Database, leagueId: number, round: number): string {
  return cupRoundLabel(db, leagueId, round) ?? `${round}. HAFTA`;
}

export function isCupKnockoutMatch(db: Database, matchId: number): boolean {
  const row = db.prepare("SELECT stage FROM cup_match_info WHERE match_id = ?").get(matchId) as { stage: CupStage } | undefined;
  return row !== undefined && row.stage !== "group";
}

