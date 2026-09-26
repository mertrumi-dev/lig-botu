// Günün maçları mesajı: TYL görseli (gorsel/macgunu.ts) + kısa metin satırı. Görsel çizilemezse eski embed kart gönderilir.
// Görselin verisi (logo yolu, kadro + mevki, sezon no) burada veritabanından toplanır.

import { AttachmentBuilder, type MessageCreateOptions } from "discord.js";
import type { Database } from "../db/index.ts";
import { findLeagueById } from "../db/leagues.ts";
import { findById } from "../db/players.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { renderMatchDayImage, type MatchDayTeam } from "../gorsel/macgunu.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { formatTime } from "./time.ts";
import { buildDailyMatchMessage, type DailyKind, type MatchView } from "./view.ts";

/** Takımın görsel verisi: logo (diskteki tam yol), kadro (C1, C2, sonra oyuncular) ve mevkiler. */
export function matchDayTeam(db: Database, dataDir: string, teamId: number, fallbackName: string): MatchDayTeam {
  const app = findApplicationById(db, teamId);
  return {
    name: app?.name ?? fallbackName,
    logoPath: app?.logoPath ? uploadAbsolutePath(dataDir, app.logoPath) : null,
    roster: getRoster(db, teamId).map((m) => ({ name: m.gameName, position: findById(db, m.playerId)?.position ?? null, role: m.role })),
  };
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
      home: matchDayTeam(ctx.db, ctx.config.dataDir, v.home.id, v.home.name),
      away: matchDayTeam(ctx.db, ctx.config.dataDir, v.away.id, v.away.name),
      status: info.kind === "time" ? { kind: "time", time: formatTime(info.timeMin), note: dailyNote(info) } : { kind: "postponed", byTeamName: info.byTeamName },
    });
    // Metin satırı bildirim önizlemesi ve arama için; asıl içerik görsel.
    const line = info.kind === "time" ? `🕒 **${v.home.name} - ${v.away.name}** · Maç saati **${formatTime(info.timeMin)}**` : `⏸️ **${v.home.name} - ${v.away.name}** · Ertelendi (${info.byTeamName} tarafından)`;
    return { content: `${line} · ${v.leagueName} ${round}. Hafta`, files: [new AttachmentBuilder(png, { name: `gunun-maci-${v.match.id}.png` })] };
  } catch (err) {
    log.error("Günün maçları görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: v.match.id });
    return buildDailyMatchMessage(v.leagueName, round, v.home.name, v.away.name, info);
  }
}
