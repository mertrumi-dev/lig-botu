// Canlı puan durumu: puan durumu kanalında bot tarafından sabitlenen tek mesaj; her sonuç onayı / geri alma / hükmen / takım kapatma
// sonrası aynı mesaj yeniden çizilir. Günlük 02:00 görseli aynen devam eder (arşiv); bu mesaj "şu an" içindir.

import { AttachmentBuilder, type Guild } from "discord.js";
import { findLeagueById, setLiveStandingsMessageId, type League } from "../db/leagues.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { disputeLines, standingsAttachment } from "./post.ts";

function liveText(ctx: AppContext, league: League): string {
  // Görselde olmayan tek bilgi açık itirazlar; yoksa yalnızca görsel (kullanıcı kararı 2026-09-27).
  return disputeLines(ctx, league.id).join("\n");
}

/** Canlı tabloyu günceller (yoksa gönderip sabitler). Hata paylaşımı durdurmaz; dosya loguna yazılır. */
export async function refreshLiveStandings(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.status !== "active" || league.lastPostedRound === 0) return;
  try {
    const channel = await guild.channels.fetch(league.standingsChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return;
    const png = await standingsAttachment(ctx, league, league.lastPostedRound);
    const file = new AttachmentBuilder(png, { name: "canli-puan-tablosu.png" });
    const content = liveText(ctx, league);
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
