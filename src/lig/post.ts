// Haftanın fikstürünü lig kanalına gönderir: metin (rol etiketleri) + PNG görsel; tüm haftalar toplu atılmaz.
// Puan tablosu görseli burada çizilir ama yalnızca canlı mesaj olarak gönderilir (lig/live.ts; kullanıcı kararı 2026-09-27).
// Gönderim başarısızlığı işlemi durdurmaz; uyarı metni döner, dosya loguna yazılır.

import { AttachmentBuilder, type ActionRowBuilder, type ButtonBuilder, type Guild } from "discord.js";
import { listOpenDisputes } from "../db/disputes.ts";
import { closedTeamIds, getLeagueTeamIds, slotAliases, type League } from "../db/leagues.ts";
import { findMatchById, listMatches, type Match } from "../db/matches.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { byeTeams, totalRounds } from "./fixture.ts";
import { renderWeekDividerGif } from "../gorsel/hafta.ts";
import { renderStandingsImage, renderWeekImage, type ImageTeamMap } from "./image.ts";
import { weekMentions, type TeamMap } from "./render.ts";
import { computeStandings } from "./standings.ts";
import { reportButtonRow } from "../mac/view.ts";

export function leagueTeamMap(ctx: AppContext, leagueId: number, teamIds: readonly number[]): TeamMap {
  const closed = new Set(closedTeamIds(ctx.db, leagueId));
  const map = new Map<number, { name: string; roleId: string | null; logoPath: string | null }>();
  for (const id of teamIds) {
    const app = findApplicationById(ctx.db, id);
    map.set(id, {
      name: `${app?.name ?? `#${id}`}${closed.has(id) ? " (kapandı)" : ""}`,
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

async function send(guild: Guild, channelId: string, content: string, files: readonly AttachmentBuilder[], what: string, components: ActionRowBuilder<ButtonBuilder>[] = []): Promise<string | null> {
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Lig kanalı bulunamadı veya yazılabilir değil", { channelId, what });
      return `${what} gönderilemedi: kanal bulunamadı ya da bot yazamıyor (<#${channelId}>).`;
    }
    await channel.send({ content, files: [...files], components });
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

const dividersSent = new Set<string>();

/**
 * Hafta ayracı (kullanıcı isteği 2026-09-27): haftanın ilk mesajı olarak "N. HAFTA" GIF'i, o haftanın mesajlarının düştüğü lig
 * kanallarına (fikstür, maç sonuçları, saat ayarlama, günün maçları; aynı kanal bir kez). Puan kanalı (yalnızca canlı mesajlar) ve
 * krallık kanalları (biten haftanın ödülleri yeni haftanın başında düşer) hariç. Aynı hafta tekrar denenirse (paylaşım yeniden
 * denemesi) ikinci kez atılmaz. Hata paylaşımı durdurmaz; yalnızca dosya loguna yazılır.
 */
export async function postWeekDivider(guild: Guild, ctx: AppContext, league: League, round: number): Promise<void> {
  const key = `${league.id}:${round}`;
  if (dividersSent.has(key)) return;
  dividersSent.add(key);
  let gif: Buffer;
  try {
    gif = await renderWeekDividerGif({ round, leagueName: league.name, seasonNumber: seasonNumber(ctx, league) || null });
  } catch (err) {
    log.error("Hafta ayracı çizilemedi", { err, leagueId: league.id, round });
    return;
  }
  const ids = new Set([league.fixtureChannelId, league.resultsChannelId, league.scheduleChannelId, league.dailyMatchesChannelId].filter((id): id is string => Boolean(id)));
  for (const id of ids) {
    await send(guild, id, "", [new AttachmentBuilder(gif, { name: `hafta-${round}.gif` })], `${round}. hafta ayracı`);
  }
}

/** Günün (haftanın) fikstürü: rol etiketli metin + görsel. */
export async function postWeek(guild: Guild, ctx: AppContext, league: League, round: number, day: Date): Promise<string | null> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const teams = leagueTeamMap(ctx, league.id, teamIds);
  const matches = listMatches(ctx.db, league.id, round);
  const file = await weekAttachment(ctx, league, round, teamIds, matches, teams);
  // Yalnızca takım rolü etiketleri (bildirim için); maçlar görselde (kullanıcı kararı 2026-09-27).
  const text = weekMentions(round, teamIds, matches, teams);
  // Haftanın maçları bitince kaptanlar buradan sonuç bildirir.
  return send(guild, league.fixtureChannelId, text, [file], `${round}. hafta fikstürü`, [reportButtonRow()]);
}

/** Puan tablosu görseli (PNG); günlük paylaşım ve canlı tablo aynı çizimi kullanır. */
export async function standingsAttachment(ctx: AppContext, league: League, playedRounds: number): Promise<Buffer> {
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  const teams = leagueTeamMap(ctx, league.id, teamIds);
  const names = new Map([...teams].map(([id, t]) => [id, t.name]));
  // Slot devri: devredilen takımın geçmiş maçları slotun güncel sahibine yazılır.
  const alias = slotAliases(ctx.db, league.id);
  const owner = (id: number) => alias.get(id) ?? id;
  const rows = computeStandings(
    teamIds,
    listMatches(ctx.db, league.id).map((m) => ({ home: owner(m.homeTeamId), away: owner(m.awayTeamId), homeScore: m.homeScore, awayScore: m.awayScore, status: m.status, unreported: m.unreported })),
    names,
  );
  return renderStandingsImage({
    leagueName: league.name,
    seasonNumber: seasonNumber(ctx, league),
    playedRounds,
    totalRounds: totalRounds(teamIds.length),
    rows,
    teams: imageTeams(teams),
  });
}

/** Açık itirazı olan maçlar: "⚖️ İtirazlı: A – B" satırları (yoksa boş). */
export function disputeLines(ctx: AppContext, leagueId: number): string[] {
  const name = (id: number) => findApplicationById(ctx.db, id)?.name ?? `#${id}`;
  return listOpenDisputes(ctx.db, leagueId).map((d) => {
    const m = findMatchById(ctx.db, d.matchId);
    return m ? `⚖️ İtirazlı maç: ${name(m.homeTeamId)} – ${name(m.awayTeamId)} (itiraz #${d.id}, yetkili kararı bekliyor)` : `⚖️ İtiraz #${d.id} bekliyor`;
  });
}
