// Sezon kapanışı: lig kilitlenir ('finished'), final tablo + krallar + sezonun takımı + maçın adamı sayıları arşive yazılır,
// puan kanalına "Sezon Özeti" (final tablo görseli) ve krallık kanalına final liderler atılır. /gecmis arşivden okur.

import { AttachmentBuilder, EmbedBuilder, type Guild } from "discord.js";
import { finishLeague, getLeagueTeamIds, slotAliases, type League } from "../db/leagues.ts";
import { listMatches } from "../db/matches.ts";
import { listOpenDisputes } from "../db/disputes.ts";
import type { Database } from "../db/index.ts";
import { getSeasonById } from "../db/seasons.ts";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import { findById } from "../db/players.ts";
import { existsSync } from "node:fs";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { renderChampionImage, renderSeasonAwardsImage, type ChampionInput, type SeasonAwardsInput } from "../gorsel/sezon.ts";
import { postAnnouncement } from "./announce.ts";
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
  // Maçı başka yoldan (hükmen / süre sonu 0-0) sonuçlanmış bekleyen bildirim onaylanamaz; kapanışı sonsuza kadar kilitlemesin.
  const pending = (
    db
      .prepare("SELECT COUNT(*) AS n FROM match_reports r JOIN matches m ON m.id = r.match_id WHERE r.league_id = ? AND r.status = 'pending' AND m.status = 'scheduled'")
      .get(league.id) as { n: number }
  ).n;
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

function existingPath(ctx: AppContext, relative: string | null | undefined): string | null {
  if (!relative) return null;
  const abs = uploadAbsolutePath(ctx.config.dataDir, relative);
  return existsSync(abs) ? abs : null;
}

/** Şampiyon görselinin verisi: final tablonun birincisi, kadrosu (mevki, kaptan) ve sezon istatistikleri. */
export function championInput(ctx: AppContext, league: League, archive: SeasonArchive, totals: readonly PlayerTotals[]): ChampionInput | null {
  const first = archive.standings[0];
  const app = first ? findApplicationById(ctx.db, first.teamId) : null;
  if (!first || !app) return null;
  const second = archive.standings[1];
  const roster = getRoster(ctx.db, app.id).map((m) => {
    const p = findById(ctx.db, m.playerId);
    const t = totals.find((x) => x.playerId === m.playerId);
    return { name: m.gameName, avatarPath: null, position: p?.position ?? null, role: m.role, goals: t?.goals ?? 0, assists: t?.assists ?? 0, cleanSheets: t?.cleanSheets ?? 0 };
  });
  const roleOrder = { c1: 0, c2: 1, player: 2 } as const;
  roster.sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || POSITION_KEYS.indexOf(a.position ?? "fw") - POSITION_KEYS.indexOf(b.position ?? "fw"));
  return {
    leagueName: league.name,
    seasonNumber: archive.seasonNumber,
    team: { name: app.name, logoPath: existingPath(ctx, app.logoPath) },
    record: { played: first.played, won: first.won, drawn: first.drawn, lost: first.lost, gf: first.gf, ga: first.ga, points: first.points },
    margin: second ? first.points - second.points : null,
    roster,
  };
}

/** Sezon ödülleri görselinin verisi: kürsü, krallar, sezonun takımı, en çok maçın adamı. */
export function awardsInput(ctx: AppContext, league: League, archive: SeasonArchive, totals: readonly PlayerTotals[]): SeasonAwardsInput {
  // Kayıttaki görsel oyun içi profil ekran görüntüsüdür, fotoğraf olarak çizilmez (baş harfler).
  const avatarOf = (_playerId: number | undefined): string | null => null;
  const king = (k: "goals" | "assists" | "cleanSheets") => {
    const top = leaders(totals, k, 1)[0];
    return top ? { name: top.gameName, team: top.teamName, avatarPath: avatarOf(top.playerId), value: top[k] } : null;
  };
  const starters = teamOfWeek(totals).starters;
  const seasonTeam: SeasonAwardsInput["seasonTeam"] = {};
  for (const pos of POSITION_KEYS) {
    const s = starters[pos];
    if (s) seasonTeam[pos] = { name: s.gameName, team: s.teamName, avatarPath: avatarOf(s.playerId) };
  }
  const mvp = archive.mvpCounts[0];
  const mvpPlayer = mvp ? totals.find((t) => t.gameName === mvp.name) : undefined;
  return {
    leagueName: league.name,
    seasonNumber: archive.seasonNumber,
    podium: archive.standings.slice(0, 3).map((r) => ({ name: r.name, logoPath: existingPath(ctx, findApplicationById(ctx.db, r.teamId)?.logoPath), points: r.points })),
    kings: { goals: king("goals"), assists: king("assists"), cleanSheets: king("cleanSheets") },
    seasonTeam,
    mvp: mvp ? { name: mvp.name, team: mvp.team, avatarPath: avatarOf(mvpPlayer?.playerId), value: mvp.count } : null,
  };
}

/**
 * Kapanış paylaşımı: puan kanalına şampiyon + sezon ödülleri + final tablo görselleri (çizilemezse yazılı özet), duyuru kanalına
 * şampiyon görseliyle tebrik (takım rolü ve kaptanlar etiketli), krallık kanalına final liderler. Uyarıları döner.
 */
export async function postSeasonSummary(ctx: AppContext, guild: Guild, league: League, archive: SeasonArchive, playedRounds: number): Promise<string[]> {
  const warnings: string[] = [];
  const totals = leagueTotals(ctx.db, league.id);
  const champion = archive.championTeamId === null ? null : findApplicationById(ctx.db, archive.championTeamId);
  const input = championInput(ctx, league, archive, totals);
  let championPng: Buffer | null = null;
  let awardsPng: Buffer | null = null;
  try {
    if (input) championPng = await renderChampionImage(input);
    awardsPng = await renderSeasonAwardsImage(awardsInput(ctx, league, archive, totals));
  } catch (err) {
    log.error("Sezon sonu görselleri çizilemedi; yazılı özete düşülüyor", { err, leagueId: league.id });
  }
  try {
    const channel = await guild.channels.fetch(league.standingsChannelId);
    if (channel && channel.isTextBased() && channel.isSendable()) {
      const png = await standingsAttachment(ctx, league, playedRounds);
      const files = [
        ...(championPng ? [new AttachmentBuilder(championPng, { name: "sampiyon.png" })] : []),
        ...(awardsPng ? [new AttachmentBuilder(awardsPng, { name: "sezon-odulleri.png" })] : []),
        new AttachmentBuilder(png, { name: "final-puan-tablosu.png" }),
      ];
      await channel.send({
        content: `🏁 **${league.name} tamamlandı ve arşivlendi.** Şampiyon: **${archive.championName ?? "—"}** 🎉`,
        ...(awardsPng ? {} : { embeds: [buildArchiveEmbed(archive)] }),
        files,
      });
    } else warnings.push("Puan kanalına özet gönderilemedi.");
  } catch (err) {
    log.error("Sezon özeti gönderilemedi", { err, leagueId: league.id });
    warnings.push("Puan kanalına özet gönderilemedi.");
  }
  if (championPng && champion && league.announceChannelId) {
    const captains = getRoster(ctx.db, champion.id).filter((m) => m.role !== "player").map((m) => `<@${m.discordUserId}>`);
    const tags = [champion.roleId ? `<@&${champion.roleId}>` : null, ...captains].filter(Boolean).join(" ");
    const w = await postAnnouncement(ctx, guild, league, {
      content: `🏆 **${archive.seasonNumber}. Sezon ${league.name} şampiyonu ${champion.name}!** Tebrikler ${tags}`.trim(),
      files: [new AttachmentBuilder(championPng, { name: "sampiyon.png" })],
    });
    if (w) warnings.push(w);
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
