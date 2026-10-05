// Maç konuları (thread): hafta açılınca saat ayarlama kanalında her maç için bir konu; teklif, erteleme talebi, rakip gelmedi ve
// kapanış mesajları buraya düşer. Konu yoksa (izin yok / kanal metin değil) mesajlar kanala düşer — akış durmaz.

import { ChannelType, ThreadAutoArchiveDuration, type Guild, type MessageCreateOptions, type TextBasedChannel } from "discord.js";
import { findLeagueById } from "../db/leagues.ts";
import { listOpenScheduling, setSchedulingThread } from "../db/scheduling.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { loadMatchView } from "./state.ts";
import { cupRoundText } from "../kupa/label.ts";
import { threadClosingPayload, threadOpeningPayload } from "./images.ts";
import type { MatchView } from "./view.ts";

/** Hafta açılınca: o haftanın açık maçları için konu açar (varsa atlar). */
export async function openMatchThreads(ctx: AppContext, guild: Guild, leagueId: number, playRound: number): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league?.scheduleChannelId) return;
  let channel;
  try {
    channel = await guild.channels.fetch(league.scheduleChannelId);
  } catch {
    channel = null;
  }
  if (!channel || channel.type !== ChannelType.GuildText) return;
  for (const s of listOpenScheduling(ctx.db, leagueId, playRound)) {
    if (s.threadId) continue;
    const v = loadMatchView(ctx, s.matchId);
    if (!v) continue;
    try {
      const thread = await channel.threads.create({
        name: `${cupRoundText(ctx.db, leagueId, playRound) ?? `H${playRound}`} · ${v.home.name} vs ${v.away.name}`.slice(0, 100),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
        reason: `Maç konusu (${playRound}. hafta)`,
      });
      setSchedulingThread(ctx.db, s.matchId, thread.id);
      await thread.send(await threadOpeningPayload(ctx, v));
    } catch (err) {
      log.warn("Maç konusu açılamadı (kanal izinleri: Konu Oluştur / Konularda Mesaj Gönder)", { err, matchId: s.matchId });
    }
  }
}

/** Mesajın düşeceği yer: maçın konusu (arşivliyse açılır), yoksa saat ayarlama kanalı. */
export async function matchChannel(ctx: AppContext, guild: Guild, v: MatchView): Promise<(TextBasedChannel & { send(o: MessageCreateOptions): Promise<unknown> }) | null> {
  if (v.scheduling.threadId) {
    try {
      const thread = await guild.channels.fetch(v.scheduling.threadId);
      if (thread?.isThread()) {
        if (thread.archived) await thread.setArchived(false).catch(() => null);
        return thread;
      }
    } catch (err) {
      log.warn("Maç konusu bulunamadı; kanala yazılacak", { err, matchId: v.match.id });
    }
  }
  const league = findLeagueById(ctx.db, v.match.leagueId);
  if (!league?.scheduleChannelId) return null;
  try {
    const channel = await guild.channels.fetch(league.scheduleChannelId);
    return channel && channel.isTextBased() && channel.isSendable() ? channel : null;
  } catch {
    return null;
  }
}

/** Karara bağlanan maç: konuya kapanış mesajı (+ yetkili geri alma butonu) ve arşiv. Anlaşılan maçta arşivlenmez (rakip gelmedi için açık kalır). */
export async function closeMatchThread(ctx: AppContext, guild: Guild, v: MatchView, archive: boolean): Promise<void> {
  if (!v.scheduling.threadId) return;
  try {
    const thread = await guild.channels.fetch(v.scheduling.threadId);
    if (!thread?.isThread()) return;
    if (thread.archived) await thread.setArchived(false).catch(() => null);
    await thread.send(await threadClosingPayload(ctx, v));
    if (archive) await thread.setArchived(true).catch(() => null);
  } catch (err) {
    log.warn("Maç konusu kapatılamadı", { err, matchId: v.match.id });
  }
}

/** Hafta kapanırken o haftanın tüm konuları arşivlenir. */
export async function archiveRoundThreads(ctx: AppContext, guild: Guild, leagueId: number, playRound: number): Promise<void> {
  const rows = ctx.db.prepare("SELECT thread_id FROM match_scheduling WHERE league_id = ? AND play_round = ? AND thread_id IS NOT NULL").all(leagueId, playRound) as Array<{ thread_id: string }>;
  for (const r of rows) {
    try {
      const thread = await guild.channels.fetch(r.thread_id);
      if (thread?.isThread() && !thread.archived) await thread.setArchived(true);
    } catch {
      // konu silinmiş olabilir
    }
  }
}
