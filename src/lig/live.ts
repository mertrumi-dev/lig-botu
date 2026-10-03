// Canlı puan durumu: puan durumu kanalında bot tarafından sabitlenen tek mesaj; her sonuç onayı / geri alma / hükmen / takım kapatma
// sonrası aynı mesaj yeniden çizilir. Günlük 02:00 görseli aynen devam eder (arşiv); bu mesaj "şu an" içindir.

import { AttachmentBuilder, TimestampStyles, time, type Guild } from "discord.js";
import { findLeagueById, setLiveStandingsMessageId, type League } from "../db/leagues.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { refreshCupLive } from "../kupa/post.ts";
import { disputeLines, standingsAttachment } from "./post.ts";
import { TIEBREAK_NOTE } from "./standings.ts";

function liveText(ctx: AppContext, league: League, now: Date): string {
  const week = league.lastPostedRound > 0 ? `${league.lastPostedRound}. hafta devam ediyor` : "lig henüz başlamadı";
  return [`📊 **${league.name} — CANLI PUAN DURUMU** · ${week} · son güncelleme ${time(now, TimestampStyles.RelativeTime)}`, ...disputeLines(ctx, league.id), `-# ${TIEBREAK_NOTE}`].join("\n");
}

/** Canlı tabloyu günceller (yoksa gönderip sabitler). Hata paylaşımı durdurmaz; dosya loguna yazılır. */
export async function refreshLiveStandings(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (league?.cupId != null) {
    // Kupa: canlı grup tablosu + eleme ağacı (kupanın tablo kanalında).
    const warnings = await refreshCupLive(ctx, guild, league.cupId).catch((err: unknown) => [String(err)]);
    if (warnings.length > 0) log.warn("Kupa canlı görselleri güncellenemedi", { leagueId, cupId: league.cupId, warnings });
    return;
  }
  if (!league || league.status !== "active" || league.lastPostedRound === 0) return;
  try {
    const channel = await guild.channels.fetch(league.standingsChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return;
    const png = await standingsAttachment(ctx, league, league.lastPostedRound);
    const file = new AttachmentBuilder(png, { name: "canli-puan-tablosu.png" });
    const content = liveText(ctx, league, new Date());
    if (league.liveStandingsMessageId) {
      const existing = await channel.messages.fetch(league.liveStandingsMessageId).catch(() => null);
      if (existing) {
        await existing.edit({ content, files: [file], attachments: [] });
        return;
      }
      log.warn("Canlı puan tablosu mesajı bulunamadı; yeniden gönderiliyor", { leagueId });
    }
    const sent = await channel.send({ content, files: [file] });
    setLiveStandingsMessageId(ctx.db, leagueId, sent.id);
    await sent.pin().catch((err: unknown) => log.warn("Canlı puan tablosu sabitlenemedi (Mesajları Yönet izni?)", { err, leagueId }));
  } catch (err) {
    log.error("Canlı puan tablosu güncellenemedi", { err, leagueId });
  }
}
