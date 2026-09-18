// Fikstür ve puan durumunu lig kanallarına gönderir. Başlatmada (tüm fikstür + boş tablo) ve haftalık paylaşımda kullanılır.
// Gönderim başarısızlığı işlemi durdurmaz; uyarı metni döner, dosya loguna yazılır.

import type { EmbedBuilder, Guild } from "discord.js";
import { getLeagueTeamIds, type League } from "../db/leagues.ts";
import { listMatches } from "../db/matches.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { buildFullFixtureEmbeds, buildStandingsEmbed, buildWeekEmbed, type TeamMap } from "./render.ts";
import { computeStandings } from "./standings.ts";

const EMBEDS_PER_MESSAGE = 10;

export function leagueTeamMap(ctx: AppContext, teamIds: readonly number[]): TeamMap {
  const map = new Map<number, { name: string; roleId: string | null }>();
  for (const id of teamIds) {
    const app = findApplicationById(ctx.db, id);
    map.set(id, { name: app?.name ?? `#${id}`, roleId: app?.roleId ?? null });
  }
  return map;
}

async function sendEmbeds(guild: Guild, channelId: string, embeds: readonly EmbedBuilder[], what: string): Promise<string | null> {
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Lig kanalı bulunamadı veya yazılabilir değil", { channelId, what });
      return `${what} gönderilemedi: kanal bulunamadı ya da bot yazamıyor (<#${channelId}>).`;
    }
    for (let i = 0; i < embeds.length; i += EMBEDS_PER_MESSAGE) {
      await channel.send({ embeds: embeds.slice(i, i + EMBEDS_PER_MESSAGE) });
    }
    return null;
  } catch (err) {
    log.error("Lig kanalına gönderim başarısız", { err, channelId, what });
    return `${what} gönderilemedi (<#${channelId}>); kanal izinlerini kontrol edin.`;
  }
}

export async function postFullFixture(guild: Guild, ctx: AppContext, league: League): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const embeds = buildFullFixtureEmbeds(league, teamIds, listMatches(ctx.db, league.id), leagueTeamMap(ctx, teamIds));
  return sendEmbeds(guild, league.fixtureChannelId, embeds, "Fikstür");
}

export async function postWeek(guild: Guild, ctx: AppContext, league: League, round: number, day: Date): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const embed = buildWeekEmbed(league, round, day, teamIds, listMatches(ctx.db, league.id, round), leagueTeamMap(ctx, teamIds));
  return sendEmbeds(guild, league.fixtureChannelId, [embed], `${round}. hafta fikstürü`);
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
  return sendEmbeds(guild, league.standingsChannelId, [buildStandingsEmbed(league, rows, teams, playedRounds)], "Puan durumu");
}
