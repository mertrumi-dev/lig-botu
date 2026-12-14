import type { Database } from "../db/index.ts";
import { findById } from "../db/players.ts";
import { tournamentRecordsOf } from "../db/turnuva.ts";
import { placementPlain, placementText, roundLabel, type Placement } from "./bracket.ts";
import { recordMatchText, recordPlacement } from "./view.ts";

export interface TournamentHistoryLine {
  readonly name: string;

  readonly seasonNumber: number | null;
  readonly placementKind: Placement["kind"];

  readonly placement: string;

  readonly placementPlain: string;
  readonly champion: boolean;
  readonly won: number;
  readonly lost: number;

  readonly matches: readonly string[];

  readonly rows: ReadonlyArray<{
    readonly round: string;
    readonly opponent: string;
    readonly score: string;
    readonly result: "G" | "M" | null;

    readonly own: number | null;
    readonly their: number | null;
    readonly forfeit: boolean;
    readonly decidedAt: string | null;
  }>;
}

export function tournamentHistory(db: Database, playerId: number): TournamentHistoryLine[] {
  return tournamentRecordsOf(db, playerId).map((rec) => {
    const p = recordPlacement(rec, playerId);
    const real = rec.matches.filter((m) => !m.bye && m.won !== null);
    const total = rec.tournament.totalRounds;
    const opp = (id: number | null) => (id === null ? "—" : (findById(db, id)?.gameName ?? `#${id}`));
    const seasonId = rec.tournament.seasonId;
    const season = seasonId === null ? undefined : (db.prepare("SELECT number FROM seasons WHERE id = ?").get(seasonId) as { number: number } | undefined);
    return {
      name: rec.tournament.name,
      seasonNumber: season?.number ?? null,
      placementKind: p.kind,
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
          own: m.own,
          their: m.their,
          forfeit: m.forfeit,
          decidedAt: m.decidedAt,
        })),
    };
  });
}

