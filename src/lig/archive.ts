// Sezon kapanışı: lig kilitlenir ('finished'), final tablo + krallar + sezonun takımı + maçın adamı sayıları arşive yazılır,
// puan kanalına "Sezon Özeti" (final tablo görseli) ve krallık kanalına final liderler atılır. /gecmis arşivden okur.

import { AttachmentBuilder, EmbedBuilder, type Guild } from "discord.js";
import { finishLeague, getLeagueTeamIds, slotAliases, type League } from "../db/leagues.ts";
import { listMatches } from "../db/matches.ts";
import { listOpenDisputes } from "../db/disputes.ts";
import type { Database } from "../db/index.ts";
import { getSeasonById } from "../db/seasons.ts";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { renderLeadersImage } from "../istatistik/image.ts";
import { imagePaths } from "../istatistik/post.ts";
import { leaders, playerOfWeek, teamOfWeek } from "../istatistik/rank.ts";
import { leagueTotals, roundTotals, type PlayerTotals } from "../istatistik/stats.ts";
import { POSITIONS, POSITION_KEYS, type Position } from "../kayit/positions.ts";
import { log } from "../logger.ts";
import { standingsAttachment } from "./post.ts";
import { computeStandings, type StandingRow } from "./standings.ts";

export interface ArchiveRow {
  readonly teamId: number;
  readonly name: string;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly gf: number;
  readonly ga: number;
  readonly points: number;
}
export interface ArchiveLeader {
  readonly name: string;
  readonly team: string;
  readonly value: number;
}
export interface SeasonArchive {
  readonly id: number;
  readonly leagueId: number;
  readonly seasonNumber: number;
  readonly leagueName: string;
  readonly championTeamId: number | null;
  readonly championName: string | null;
  readonly standings: ArchiveRow[];
  readonly leaders: Record<"goals" | "assists" | "cleanSheets", ArchiveLeader[]>;
  readonly seasonTeam: Partial<Record<Position, { name: string; team: string }>>;
  readonly mvpCounts: Array<{ name: string; team: string; count: number }>;
  readonly createdAt: string;
}

/** Kapanışa engel olan şeyler (boşsa kapatılabilir). */
export function closeBlockers(db: Database, league: League): string[] {
  const blockers: string[] = [];
  if (league.status !== "active") blockers.push("Lig devam etmiyor.");
  if (league.nextPostAt !== null) blockers.push("Tüm haftalar henüz paylaşılmadı (son hafta ve final puan tablosu atılmalı).");
  const open = listMatches(db, league.id).filter((m) => m.status === "scheduled").length;
  if (open > 0) blockers.push(`${open} maç hâlâ oynanmamış/karara bağlanmamış görünüyor.`);
  const pending = (db.prepare("SELECT COUNT(*) AS n FROM match_reports WHERE league_id = ? AND status = 'pending'").get(league.id) as { n: number }).n;
  if (pending > 0) blockers.push(`${pending} sonuç bildirimi onay bekliyor.`);
  const disputes = listOpenDisputes(db, league.id).length;
  if (disputes > 0) blockers.push(`${disputes} itiraz karara bağlanmadı.`);
  return blockers;
}

function finalRows(db: Database, league: League): { rows: StandingRow[]; names: Map<number, string> } {
  const teamIds = getLeagueTeamIds(db, league.id);
  const names = new Map(teamIds.map((id) => [id, findApplicationById(db, id)?.name ?? `#${id}`]));
  const alias = slotAliases(db, league.id);
  const owner = (id: number) => alias.get(id) ?? id;
  const rows = computeStandings(
    teamIds,
    listMatches(db, league.id).map((m) => ({ home: owner(m.homeTeamId), away: owner(m.awayTeamId), homeScore: m.homeScore, awayScore: m.awayScore, status: m.status, unreported: m.unreported })),
    names,
  );
  return { rows, names };
}

/** Sezon takımı: sezon toplamlarına göre mevki başına en iyi (haftanın takımı kuralıyla). */
function seasonTeam(totals: readonly PlayerTotals[]): Partial<Record<Position, { name: string; team: string }>> {
  const t = teamOfWeek(totals);
  const out: Partial<Record<Position, { name: string; team: string }>> = {};
  for (const p of POSITION_KEYS) {
    const s = t.starters[p];
    if (s) out[p] = { name: s.gameName, team: s.teamName };
  }
  return out;
}

/** Ligi kilitler ve arşivi yazar; engel varsa null. Tek işlem değil (arşiv hesabı salt okunur, kilit son adım). */
export function archiveLeague(db: Database, league: League, maxRound: number): SeasonArchive | null {
  if (closeBlockers(db, league).length > 0) return null;
  const { rows, names } = finalRows(db, league);
  const totals = leagueTotals(db, league.id);
  const lead = (k: "goals" | "assists" | "cleanSheets") => leaders(totals, k, 3).map((p) => ({ name: p.gameName, team: p.teamName, value: p[k] }));
  const mvpMap = new Map<string, { name: string; team: string; count: number }>();
  for (let r = 1; r <= maxRound; r++) {
    const mvp = playerOfWeek(roundTotals(db, league.id, r));
    if (!mvp) continue;
    const cur = mvpMap.get(mvp.gameName) ?? { name: mvp.gameName, team: mvp.teamName, count: 0 };
    mvpMap.set(mvp.gameName, { ...cur, count: cur.count + 1 });
  }
  const seasonNumber = getSeasonById(db, league.seasonId)?.number ?? 0;
  const champion = rows[0] ?? null;
  const archive = {
    leagueId: league.id,
    seasonNumber,
    leagueName: league.name,
    championTeamId: champion?.teamId ?? null,
    championName: champion ? (names.get(champion.teamId) ?? null) : null,
    standings: rows.map((r) => ({ teamId: r.teamId, name: names.get(r.teamId) ?? `#${r.teamId}`, played: r.played, won: r.won, drawn: r.drawn, lost: r.lost, gf: r.goalsFor, ga: r.goalsAgainst, points: r.points })),
    leaders: { goals: lead("goals"), assists: lead("assists"), cleanSheets: lead("cleanSheets") },
    seasonTeam: seasonTeam(totals),
    mvpCounts: [...mvpMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "tr")),
  };
  db.exec("BEGIN");
  try {
    if (!finishLeague(db, league.id)) {
      db.exec("ROLLBACK");
      return null;
    }
    const r = db
      .prepare(
        `INSERT INTO season_archive (league_id, season_number, league_name, champion_team_id, champion_name, standings_json, leaders_json, season_team_json, mvp_counts_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(archive.leagueId, archive.seasonNumber, archive.leagueName, archive.championTeamId, archive.championName, JSON.stringify(archive.standings), JSON.stringify(archive.leaders), JSON.stringify(archive.seasonTeam), JSON.stringify(archive.mvpCounts));
    db.exec("COMMIT");
    return { ...archive, id: Number(r.lastInsertRowid), createdAt: new Date().toISOString() };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function listArchives(db: Database, guildId: string, seasonNumber?: number): SeasonArchive[] {
  const rows = (
    seasonNumber === undefined
      ? db.prepare("SELECT a.* FROM season_archive a JOIN leagues l ON l.id = a.league_id WHERE l.guild_id = ? ORDER BY a.season_number DESC, a.id").all(guildId)
      : db.prepare("SELECT a.* FROM season_archive a JOIN leagues l ON l.id = a.league_id WHERE l.guild_id = ? AND a.season_number = ? ORDER BY a.id").all(guildId, seasonNumber)
  ) as Array<{
    id: number; league_id: number; season_number: number; league_name: string; champion_team_id: number | null; champion_name: string | null;
    standings_json: string; leaders_json: string; season_team_json: string; mvp_counts_json: string; created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    leagueId: r.league_id,
    seasonNumber: r.season_number,
    leagueName: r.league_name,
    championTeamId: r.champion_team_id,
    championName: r.champion_name,
    standings: JSON.parse(r.standings_json) as ArchiveRow[],
    leaders: JSON.parse(r.leaders_json) as SeasonArchive["leaders"],
    seasonTeam: JSON.parse(r.season_team_json) as SeasonArchive["seasonTeam"],
    mvpCounts: JSON.parse(r.mvp_counts_json) as SeasonArchive["mvpCounts"],
    createdAt: r.created_at,
  }));
}

/** Kral satırları: aynı değerdekiler "A (T) & B (T) — 12" olarak tek satırda, sıra değere göre (TYL sezon sonu krallık biçimi). (saf) */
export function leaderLines(rows: readonly ArchiveLeader[]): string {
  const groups: Array<{ value: number; names: string[] }> = [];
  for (const l of rows) {
    const last = groups.at(-1);
    if (last && last.value === l.value) last.names.push(`${l.name} (${l.team})`);
    else groups.push({ value: l.value, names: [`${l.name} (${l.team})`] });
  }
  return groups.map((g, i) => `${i + 1}. ${g.names.join(" & ")} — ${g.value}`).join("\n") || "—";
}

export function buildArchiveEmbed(a: SeasonArchive): EmbedBuilder {
  const top = a.standings.slice(0, 5).map((r, i) => `${["🥇", "🥈", "🥉", "4.", "5."][i]} **${r.name}** — ${r.points} P (${r.won}G ${r.drawn}B ${r.lost}M, ${r.gf}-${r.ga})`);
  const lead = (k: "goals" | "assists" | "cleanSheets") => leaderLines(a.leaders[k]);
  const team = POSITION_KEYS.map((p) => `${POSITIONS[p].short}: ${a.seasonTeam[p] ? `${a.seasonTeam[p]!.name} (${a.seasonTeam[p]!.team})` : "—"}`).join(" · ");
  return new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🏆 Sezon ${a.seasonNumber} — ${a.leagueName}`)
    .setDescription([`**Şampiyon: ${a.championName ?? "—"}**`, "", ...top].join("\n"))
    .addFields(
      { name: "Gol Kralı", value: lead("goals"), inline: true },
      { name: "Asist Kralı", value: lead("assists"), inline: true },
      { name: "CS Kralı", value: lead("cleanSheets"), inline: true },
      { name: "Sezonun Takımı", value: team, inline: false },
      { name: "Maçın Adamı sayıları", value: a.mvpCounts.slice(0, 5).map((m) => `${m.name} (${m.team}) — ${m.count}`).join("\n") || "—", inline: false },
    )
    .setFooter({ text: "TYL Lig Botu · Onur listesi" })
    .setTimestamp(new Date(a.createdAt));
}

/** Kapanış paylaşımı: puan kanalına özet + final tablo görseli; krallık kanalına final liderler. Uyarıları döner. */
export async function postSeasonSummary(ctx: AppContext, guild: Guild, league: League, archive: SeasonArchive, playedRounds: number): Promise<string[]> {
  const warnings: string[] = [];
  const settings = getGuildSettings(ctx.db, guild.id);
  try {
    const channel = await guild.channels.fetch(league.standingsChannelId);
    if (channel && channel.isTextBased() && channel.isSendable()) {
      const png = await standingsAttachment(ctx, league, playedRounds);
      await channel.send({ content: `🏁 **${league.name} tamamlandı ve arşivlendi.** Şampiyon: **${archive.championName ?? "—"}** 🎉`, embeds: [buildArchiveEmbed(archive)], files: [new AttachmentBuilder(png, { name: "final-puan-tablosu.png" })] });
    } else warnings.push("Puan kanalına özet gönderilemedi.");
  } catch (err) {
    log.error("Sezon özeti gönderilemedi", { err, leagueId: league.id });
    warnings.push("Puan kanalına özet gönderilemedi.");
  }
  if (league.kingsChannelId) {
    try {
      const channel = await guild.channels.fetch(league.kingsChannelId);
      const totals = leagueTotals(ctx.db, league.id);
      if (channel && channel.isTextBased() && channel.isSendable()) {
        const files: AttachmentBuilder[] = [];
        for (const kind of ["goals", "assists", "cleanSheets"] as const) {
          const rows = leaders(totals, kind, 3);
          if (rows.length > 0) files.push(new AttachmentBuilder(await renderLeadersImage(kind, rows, { ...imagePaths(ctx), leagueName: league.name, seasonNumber: archive.seasonNumber, chip: "SEZON FİNALİ" }), { name: `final-${kind}.png` }));
        }
        if (files.length > 0) await channel.send({ content: `👑 **Sezon ${archive.seasonNumber} — ${league.name} final kralları**`, files });
      }
    } catch (err) {
      log.error("Final krallar gönderilemedi", { err, leagueId: league.id });
      warnings.push("Krallık kanalına final liderler gönderilemedi.");
    }
  }
  return warnings;
}
