// Kupa maçlarında "N. HAFTA" yerine aşama etiketi (görsel çipleri, konu adları). Lig maçında null döner; çağıran "N. HAFTA" yazar.
// Kupa maç günleri de günlük döngüde birer "hafta"dır (matches.round); etiket o günün kupa aşamasından üretilir.

import type { Database } from "../db/index.ts";
import { STAGE_LABEL, legsOf, type CupStage } from "./format.ts";

const upper = (t: string) => t.toLocaleUpperCase("tr-TR");

/** Kupa günü metni: "Grup · 2. maç günü", "Çeyrek Final · 1. maç", "Çeyrek Final · rövanş", "Final". Lig ise null. */
export function cupRoundText(db: Database, leagueId: number, round: number): string | null {
  const row = db
    .prepare("SELECT i.stage, i.leg FROM matches m JOIN cup_match_info i ON i.match_id = m.id WHERE m.league_id = ? AND m.round = ? LIMIT 1")
    .get(leagueId, round) as { stage: CupStage; leg: number } | undefined;
  if (!row) return null;
  if (row.stage === "group") return `Grup · ${round}. maç günü`;
  if (legsOf(row.stage) === 1) return STAGE_LABEL[row.stage];
  return `${STAGE_LABEL[row.stage]} · ${row.leg === 1 ? "1. maç" : "rövanş"}`;
}

/** Görsel çipi için büyük harfli kupa günü etiketi ("ÇEYREK FİNAL · 1. MAÇ"). Lig ise null. */
export function cupRoundLabel(db: Database, leagueId: number, round: number): string | null {
  const t = cupRoundText(db, leagueId, round);
  return t === null ? null : upper(t);
}

/** Görsel çipindeki gün etiketi: kupada aşama, ligde "N. HAFTA". */
export function roundChip(db: Database, leagueId: number, round: number): string {
  return cupRoundLabel(db, leagueId, round) ?? `${round}. HAFTA`;
}

/** Kupa eleme maçı mı? Elemede erteleme yok (rövanş ertesi gün; tur bitmeden sonraki tur açılamaz). */
export function isCupKnockoutMatch(db: Database, matchId: number): boolean {
  const row = db.prepare("SELECT stage FROM cup_match_info WHERE match_id = ?").get(matchId) as { stage: CupStage } | undefined;
  return row !== undefined && row.stage !== "group";
}
