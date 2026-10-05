// Saat ayarlama görünümü için veriyi toplar (maç + durum + teklifler + haklar). Salt okunur.

import { findLeagueById, type League } from "../db/leagues.ts";
import { findMatchById, listMatchesPlayedIn, maxRound, type Match } from "../db/matches.ts";
import { findScheduling, listProposals, rightsUsed, wasPostponed, type MatchScheduling, type Proposal } from "../db/scheduling.ts";
import { findOpenClaimByMatch } from "../db/noshow.ts";
import { findReportByMatch } from "../db/reports.ts";
import { teamRef } from "../discord/captain.ts";
import type { AppContext } from "../discord/types.ts";
import type { MatchView, TeamRights } from "./view.ts";
import { isCupKnockoutMatch } from "../kupa/label.ts";

function rights(ctx: AppContext, leagueId: number, match: Match, proposals: readonly Proposal[], teamId: number): TeamRights {
  return {
    proposalsUsed: proposals.filter((p) => p.teamId === teamId).length,
    forfeitUsed: rightsUsed(ctx.db, leagueId, teamId, match.half, "hukmen"),
    postponeUsed: rightsUsed(ctx.db, leagueId, teamId, match.half, "ertele"),
  };
}

function build(ctx: AppContext, league: League, match: Match, scheduling: MatchScheduling): MatchView {
  const proposals = listProposals(ctx.db, match.id);
  // Telafi günü maçı kendi haftasına geri alsa da (playRound = round) ertelenmiş sayılır: tekrar ertelenemez.
  const isPostponed = match.playRound > match.round || wasPostponed(ctx.db, match.id);
  return {
    leagueName: league.name,
    match,
    scheduling,
    proposals,
    home: teamRef(ctx, match.homeTeamId),
    away: teamRef(ctx, match.awayTeamId),
    rights: { home: rights(ctx, league.id, match, proposals, match.homeTeamId), away: rights(ctx, league.id, match, proposals, match.awayTeamId) },
    isPostponed,
    canPostpone: !isPostponed && match.playRound < maxRound(ctx.db, league.id) && !isCupKnockoutMatch(ctx.db, match.id),
    reportExists: findReportByMatch(ctx.db, match.id) !== null,
    noShowClaimOpen: findOpenClaimByMatch(ctx.db, match.id) !== null,
  };
}

/** Maçın güncel görünümü; maç, durum ya da lig yoksa null. */
export function loadMatchView(ctx: AppContext, matchId: number): MatchView | null {
  const match = findMatchById(ctx.db, matchId);
  const scheduling = findScheduling(ctx.db, matchId);
  const league = match ? findLeagueById(ctx.db, match.leagueId) : null;
  if (!match || !scheduling || !league) return null;
  return build(ctx, league, match, scheduling);
}

/** Takımın bu hafta (ligin son paylaşılan haftası) saat ayarlanacak maçları: önce ertelenen, sonra haftanın maçı. */
export function loadTeamViews(ctx: AppContext, league: League, teamId: number): MatchView[] {
  const views: MatchView[] = [];
  for (const match of listMatchesPlayedIn(ctx.db, league.id, league.lastPostedRound)) {
    if (match.homeTeamId !== teamId && match.awayTeamId !== teamId) continue;
    const scheduling = findScheduling(ctx.db, match.id);
    if (!scheduling || scheduling.playRound !== league.lastPostedRound) continue;
    views.push(build(ctx, league, match, scheduling));
  }
  return views; // listMatchesPlayedIn round'a göre sıralı: ertelenen (küçük round) önce
}
