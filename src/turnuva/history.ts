// Oyuncu profilindeki "1v1 Turnuvaları" bölümünün verisi (2026-10-09): her turnuvada derece ve maçlar. Saklanmaz, maçlardan hesaplanır.

import type { Database } from "../db/index.ts";
import { findById } from "../db/players.ts";
import { tournamentRecordsOf } from "../db/turnuva.ts";
import { placementPlain, placementText, roundLabel } from "./bracket.ts";
import { recordMatchText, recordPlacement } from "./view.ts";

export interface TournamentHistoryLine {
  readonly name: string;
  /** "🏆 Şampiyon", "🥉 3.-4. (Yarı Final)", "Elendi · Çeyrek Final" */
  readonly placement: string;
  /** Emojisiz (görsel tablo) */
  readonly placementPlain: string;
  readonly champion: boolean;
  readonly won: number;
  readonly lost: number;
  /** Tur sırasıyla: "Çeyrek Final · Ali · 3-1 G" */
  readonly matches: readonly string[];
  /** Aynı maçlar tablo için (bay hariç) */
  readonly rows: ReadonlyArray<{ readonly round: string; readonly opponent: string; readonly score: string; readonly result: "G" | "M" | null }>;
}

export function tournamentHistory(db: Database, playerId: number): TournamentHistoryLine[] {
  return tournamentRecordsOf(db, playerId).map((rec) => {
    const p = recordPlacement(rec, playerId);
    const real = rec.matches.filter((m) => !m.bye && m.won !== null);
    const total = rec.tournament.totalRounds;
    const opp = (id: number | null) => (id === null ? "—" : (findById(db, id)?.gameName ?? `#${id}`));
    return {
      name: rec.tournament.name,
      placement: placementText(p, rec.tournament.totalRounds),
      placementPlain: placementPlain(p, rec.tournament.totalRounds),
      champion: p.kind === "champion",
      won: real.filter((m) => m.won).length,
      lost: real.filter((m) => !m.won).length,
      matches: rec.matches.map((m) => recordMatchText(m, total, opp(m.opponentId))),
      rows: rec.matches
        .filter((m) => !m.bye)
        .map((m) => ({
          round: roundLabel(m.round, total),
          opponent: opp(m.opponentId),
          score: m.won === null ? "-" : m.forfeit ? "H" : `${m.own} - ${m.their}`,
          result: m.won === null ? null : m.won ? "G" : "M",
        })),
    };
  });
}
