// Saat ayarlama kanal mesajlarının görsel hali: günün maçları kartı (gorsel/macgunu.ts) ve "N. Hafta Saat Ayarlama Başladı"
// (gorsel/duyuru.ts). Mesajda kısa bir metin satırı da gider; butonlar aynen kalır. Görsel çizilemezse eski embed kart gönderilir.
// Görselin verisi (logo yolu, kadro + mevki, sezon no) burada veritabanından toplanır.

import { AttachmentBuilder, type MessageCreateOptions } from "discord.js";
import type { Database } from "../db/index.ts";
import { findLeagueById, type League } from "../db/leagues.ts";
import { listMatchesPlayedIn } from "../db/matches.ts";
import { findById } from "../db/players.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { renderScheduleStartImage } from "../gorsel/duyuru.ts";
import { renderMatchDayImage, type MatchDayTeam } from "../gorsel/macgunu.ts";
import { FORFEIT_SCORE } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { cupRoundLabel, cupRoundText } from "../kupa/label.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { PROPOSALS_PER_TEAM, formatTime } from "./time.ts";
import { buildDailyMatchMessage, buildScheduleStartMessage, type DailyKind, type MatchView } from "./view.ts";

/** Takımın görsel verisi: logo (diskteki tam yol), kadro (C1, C2, sonra oyuncular) ve mevkiler. */
export function matchDayTeam(db: Database, dataDir: string, teamId: number, fallbackName: string): MatchDayTeam {
  const app = findApplicationById(db, teamId);
  return {
    name: app?.name ?? fallbackName,
    logoPath: app?.logoPath ? uploadAbsolutePath(dataDir, app.logoPath) : null,
    roster: getRoster(db, teamId).map((m) => ({ name: m.gameName, position: findById(db, m.playerId)?.position ?? null, role: m.role })),
  };
}

/** Kupa gününde görsel çipine aşama etiketi (ligde boş: "N. HAFTA" kalır). */
function withLabel(db: Database, leagueId: number, round: number): { roundLabel?: string } {
  const label = cupRoundLabel(db, leagueId, round);
  return label ? { roundLabel: label } : {};
}

function dailyNote(info: DailyKind): string | null {
  if (info.kind !== "time") return null;
  return info.staff ? "Saat yetkili tarafından belirlendi" : info.auto ? "Anlaşma olmadı: ilk tekliflerin ortası" : null;
}

export async function buildDailyMatchPayload(ctx: AppContext, v: MatchView, info: DailyKind): Promise<MessageCreateOptions> {
  const round = v.match.playRound;
  try {
    const league = findLeagueById(ctx.db, v.match.leagueId);
    const seasonNumber = league ? (getSeasonById(ctx.db, league.seasonId)?.number ?? null) : null;
    const png = await renderMatchDayImage({
      leagueName: v.leagueName,
      seasonNumber,
      round,
      ...withLabel(ctx.db, v.match.leagueId, round),
      home: matchDayTeam(ctx.db, ctx.config.dataDir, v.home.id, v.home.name),
      away: matchDayTeam(ctx.db, ctx.config.dataDir, v.away.id, v.away.name),
      status: info.kind === "time" ? { kind: "time", time: formatTime(info.timeMin), note: dailyNote(info) } : { kind: "postponed", byTeamName: info.byTeamName },
    });
    // Metin satırı bildirim önizlemesi ve arama için; asıl içerik görsel.
    const line = info.kind === "time" ? `🕒 **${v.home.name} - ${v.away.name}** · Maç saati **${formatTime(info.timeMin)}**` : `⏸️ **${v.home.name} - ${v.away.name}** · Ertelendi (${info.byTeamName} tarafından)`;
    return { content: `${line} · ${v.leagueName} ${cupRoundText(ctx.db, v.match.leagueId, round) ?? `${round}. Hafta`}`, files: [new AttachmentBuilder(png, { name: `gunun-maci-${v.match.id}.png` })] };
  } catch (err) {
    log.error("Günün maçları görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: v.match.id });
    return buildDailyMatchMessage(v.leagueName, round, v.home.name, v.away.name, info);
  }
}

// ---------------------------------------------------------------- Saat ayarlama başladı

export const SCHEDULE_RULES: readonly string[] = [
  "Saat Ayarla butonuna bas · 20:00–02:00 arası bir saat teklif et, rakip kaptanlar etiketlenir",
  `Rakip Kabul Et der ya da yeni saat gönderir · takım başına ${PROPOSALS_PER_TEAM} teklif, biterse ilk tekliflerin ortası`,
  `Süre dolunca teklifi cevapsız bırakan taraf hükmen ${FORFEIT_SCORE}-0 kaybeder · son 30 dk'daki ilk teklif süreyi 30 dk uzatır`,
];

/** "20:00" (Türkiye saati). */
export function clockTR(d: Date): string {
  return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Istanbul" });
}

/** "N. Hafta Saat Ayarlama Başladı": görsel (son saat + bu haftanın maçları) + Saat Ayarla butonu. `postponedLines` yalnızca yazılı yedek kart için. */
export async function buildScheduleStartPayload(ctx: AppContext, league: League, round: number, deadline: Date, postponedLines: readonly string[]): Promise<MessageCreateOptions> {
  const text = buildScheduleStartMessage(league.name, league.id, round, deadline, postponedLines);
  try {
    const team = (id: number) => {
      const app = findApplicationById(ctx.db, id);
      return { name: app?.name ?? `#${id}`, logoPath: app?.logoPath ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null };
    };
    const matches = listMatchesPlayedIn(ctx.db, league.id, round)
      .filter((m) => m.status === "scheduled")
      .map((m) => ({ home: team(m.homeTeamId), away: team(m.awayTeamId), postponedFrom: m.round < round ? m.round : null }));
    const png = await renderScheduleStartImage({
      leagueName: league.name,
      seasonNumber: getSeasonById(ctx.db, league.seasonId)?.number ?? null,
      round,
      ...withLabel(ctx.db, league.id, round),
      deadline: clockTR(deadline),
      matches,
      rules: SCHEDULE_RULES,
    });
    return { content: `⏰ **${league.name} — ${cupRoundText(ctx.db, league.id, round) ?? `${round}. Hafta`} Saat Ayarlama Başladı** · son saat ${clockTR(deadline)}`, files: [new AttachmentBuilder(png, { name: `saat-ayarlama-${round}.png` })], components: text.components };
  } catch (err) {
    log.error("Saat ayarlama görseli çizilemedi; yazılı karta düşülüyor", { err, leagueId: league.id, round });
    return text;
  }
}
