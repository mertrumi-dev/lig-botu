// Oyuncu kartı verisi: veritabanından bu sezonun kart girdileri (src/kart/rating.ts) + kartta yazanlar (isim, mevki, takım, lig).
// Maç sayımı profil ile aynı kaynaktan gelir (src/profil/data.ts: oyuncu kadrodayken takımının sonuçlanmış maçları, onaylı istatistikler).
// Salt okunur; Discord'a dokunmaz.

import type { Database } from "../db/index.ts";
import { findLeagueForTeam } from "../db/leagues.ts";
import { findById, type Player } from "../db/players.ts";
import type { Season } from "../db/seasons.ts";
import { findActiveByPlayer, type MemberRole } from "../db/teams.ts";
import { leagueWeeklyHonours, membershipsOf, playerMatchLines } from "../profil/data.ts";
import { computeCard, type CardInput, type CardRating } from "./rating.ts";

export interface PlayerCard {
  readonly player: Player;
  readonly seasonNumber: number | null;
  readonly team: { readonly id: number; readonly name: string; readonly logoPath: string; readonly role: MemberRole } | null;
  readonly leagueName: string | null;
  readonly input: CardInput;
  /** Kartın altındaki sezon özeti */
  readonly summary: { readonly matches: number; readonly goals: number; readonly assists: number; readonly cleanSheets: number };
  readonly rating: CardRating;
}

const EMPTY = { matches: 0, playedMatches: 0, goals: 0, assists: 0, conceded: 0, pointMatches: 0, won: 0, drawn: 0, potw: 0, totw: 0 };

/** Bu sezonun kart girdileri ve CS toplamı (sezon yoksa ya da oyuncu hiç oynamadıysa sıfırlar). */
export function cardInputFor(db: Database, player: Player, season: Season | null): CardInput & { readonly cleanSheets: number } {
  if (!season) return { position: player.position, ...EMPTY, cleanSheets: 0 };
  const lines = playerMatchLines(db, player.id, membershipsOf(db, player.id)).filter((l) => l.seasonNumber === season.number);
  const homeTeam = db.prepare("SELECT home_team_id FROM matches WHERE id = ?");
  let playedMatches = 0;
  let conceded = 0;
  let pointMatches = 0;
  for (const l of lines) {
    if (l.unreported || l.homeScore === null || l.awayScore === null) continue;
    pointMatches += 1;
    if (l.forfeit) continue;
    const home = (homeTeam.get(l.matchId) as { home_team_id: number } | undefined)?.home_team_id;
    playedMatches += 1;
    conceded += home === l.teamId ? l.awayScore : l.homeScore;
  }
  let potw = 0;
  let totw = 0;
  for (const leagueId of new Set(lines.map((l) => l.leagueId))) {
    const h = leagueWeeklyHonours(db, leagueId).get(player.id);
    potw += h?.potw ?? 0;
    totw += h?.totw ?? 0;
  }
  return {
    position: player.position,
    matches: lines.length,
    playedMatches,
    goals: lines.reduce((s, l) => s + l.goals, 0),
    assists: lines.reduce((s, l) => s + l.assists, 0),
    conceded,
    pointMatches,
    won: lines.filter((l) => l.result === "G").length,
    drawn: lines.filter((l) => l.result === "B").length,
    potw,
    totw,
    cleanSheets: lines.reduce((s, l) => s + l.cleanSheets, 0),
  };
}

/** Oyuncu kartı; oyuncu yoksa null. */
export function loadPlayerCard(db: Database, playerId: number, season: Season | null): PlayerCard | null {
  const player = findById(db, playerId);
  if (!player) return null;
  const membership = season ? findActiveByPlayer(db, season.id, playerId) : null;
  const league = season && membership ? findLeagueForTeam(db, season.id, membership.application.id) : null;
  const { cleanSheets, ...input } = cardInputFor(db, player, season);
  return {
    player,
    seasonNumber: season?.number ?? null,
    team: membership ? { id: membership.application.id, name: membership.application.name, logoPath: membership.application.logoPath, role: membership.role } : null,
    leagueName: league?.name ?? null,
    input,
    summary: { matches: input.matches, goals: input.goals, assists: input.assists, cleanSheets },
    rating: computeCard(input),
  };
}
