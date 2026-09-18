// Fikstür ve puan tablosunu lig kanallarına gönderir: metin (rol etiketleri) + PNG görsel.
// Başlatmada (tüm haftalar + boş tablo) ve günlük paylaşımda kullanılır.
// Gönderim başarısızlığı işlemi durdurmaz; uyarı metni döner, dosya loguna yazılır.

import { AttachmentBuilder, type Guild } from "discord.js";
import { getLeagueTeamIds, type League } from "../db/leagues.ts";
import { listMatches, type Match } from "../db/matches.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { byeTeams, totalRounds } from "./fixture.ts";
import { renderStandingsImage, renderWeekImage, type ImageTeamMap } from "./image.ts";
import { fullFixtureText, standingsText, weekText, type TeamMap } from "./render.ts";
import { computeStandings } from "./standings.ts";

const FILES_PER_MESSAGE = 10; // Discord sınırı

export function leagueTeamMap(ctx: AppContext, teamIds: readonly number[]): TeamMap {
  const map = new Map<number, { name: string; roleId: string | null; logoPath: string | null }>();
  for (const id of teamIds) {
    const app = findApplicationById(ctx.db, id);
    map.set(id, {
      name: app?.name ?? `#${id}`,
      roleId: app?.roleId ?? null,
      logoPath: app ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null,
    });
  }
  return map;
}

function imageTeams(teams: TeamMap): ImageTeamMap {
  return new Map([...teams].map(([id, t]) => [id, { id, name: t.name, logoPath: t.logoPath }]));
}

function seasonNumber(ctx: AppContext, league: League): number {
  return getSeasonById(ctx.db, league.seasonId)?.number ?? 0;
}

async function send(guild: Guild, channelId: string, content: string, files: readonly AttachmentBuilder[], what: string): Promise<string | null> {
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Lig kanalı bulunamadı veya yazılabilir değil", { channelId, what });
      return `${what} gönderilemedi: kanal bulunamadı ya da bot yazamıyor (<#${channelId}>).`;
    }
    if (files.length === 0) {
      await channel.send({ content });
      return null;
    }
    for (let i = 0; i < files.length; i += FILES_PER_MESSAGE) {
      await channel.send(i === 0 ? { content, files: files.slice(i, i + FILES_PER_MESSAGE) } : { files: files.slice(i, i + FILES_PER_MESSAGE) });
    }
    return null;
  } catch (err) {
    log.error("Lig kanalına gönderim başarısız", { err, channelId, what });
    return `${what} gönderilemedi (<#${channelId}>); kanal izinlerini kontrol edin.`;
  }
}

async function weekAttachment(ctx: AppContext, league: League, round: number, teamIds: readonly number[], matches: readonly Match[], teams: TeamMap): Promise<AttachmentBuilder> {
  const roundMatches = matches.filter((m) => m.round === round);
  const png = await renderWeekImage({
    leagueName: league.name,
    seasonNumber: seasonNumber(ctx, league),
    round,
    totalRounds: totalRounds(teamIds.length),
    matches: roundMatches,
    byes: byeTeams(teamIds, roundMatches.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId }))),
    teams: imageTeams(teams),
  });
  return new AttachmentBuilder(png, { name: `fikstur-hafta-${round}.png` });
}

/** Lig başlatılınca: tüm haftalar, hafta başına bir görsel (10'arlı mesajlar). */
export async function postFullFixture(guild: Guild, ctx: AppContext, league: League): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const teams = leagueTeamMap(ctx, teamIds);
  const matches = listMatches(ctx.db, league.id);
  const rounds = totalRounds(teamIds.length);
  const files: AttachmentBuilder[] = [];
  for (let r = 1; r <= rounds; r++) files.push(await weekAttachment(ctx, league, r, teamIds, matches, teams));
  return send(guild, league.fixtureChannelId, fullFixtureText(league, rounds), files, "Fikstür");
}

/** Günün (haftanın) fikstürü: rol etiketli metin + görsel. */
export async function postWeek(guild: Guild, ctx: AppContext, league: League, round: number, day: Date): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const teams = leagueTeamMap(ctx, teamIds);
  const matches = listMatches(ctx.db, league.id, round);
  const file = await weekAttachment(ctx, league, round, teamIds, matches, teams);
  const text = weekText(league, round, totalRounds(teamIds.length), day, teamIds, matches, teams);
  return send(guild, league.fixtureChannelId, text, [file], `${round}. hafta fikstürü`);
}

export async function postStandings(guild: Guild, ctx: AppContext, league: League, playedRounds: number): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const teams = leagueTeamMap(ctx, teamIds);
  const names = new Map([...teams].map(([id, t]) => [id, t.name]));
  const rows = computeStandings(
    teamIds,
    listMatches(ctx.db, league.id).map((m) => ({ home: m.homeTeamId, away: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, status: m.status })),
    names,
  );
  const rounds = totalRounds(teamIds.length);
  const png = await renderStandingsImage({
    leagueName: league.name,
    seasonNumber: seasonNumber(ctx, league),
    playedRounds,
    totalRounds: rounds,
    rows,
    teams: imageTeams(teams),
  });
  const file = new AttachmentBuilder(png, { name: "puan-tablosu.png" });
  return send(guild, league.standingsChannelId, standingsText(league, playedRounds, rounds), [file], "Puan tablosu");
}
