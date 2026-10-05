// Canlı mesajlar (kullanıcı isteği 2026-09-27: "puan durumu yalnızca canlı olacak, her hafta atılmayacak"; "canlı krallık yap";
// "her takımın haklarının olduğu, canlı güncellenen bir tasarım"): her lig için bot tarafından sabitlenen tek mesajlar, her sonuç
// onayı / geri alma / hükmen / erteleme / takım kapatma ve günlük paylaşım sonrası aynı mesaj yeniden çizilir:
//   puan durumu kanalı → canlı puan tablosu
//   krallık kanalı     → canlı gol / asist / CS krallığı
//   hükmen hakları / erteleme hakları kanalları (isteğe bağlı; 2026-10-03) → takımların bu devrede kalan hakları
// Mesaj silinmişse yeniden gönderilir. Hatalar paylaşımı durdurmaz; dosya loguna yazılır.

import { AttachmentBuilder, type Guild } from "discord.js";
import { findLeagueById, getLeagueTeamIds, setLiveKingsMessageId, setLiveRightsMessageId, setLiveStandingsMessageId, type League } from "../db/leagues.ts";
import { listMatches } from "../db/matches.ts";
import { rightsUsed } from "../db/scheduling.ts";
import { getSeasonById } from "../db/seasons.ts";
import type { AppContext } from "../discord/types.ts";
import { liveKingsFiles } from "../istatistik/post.ts";
import { refreshCupLive } from "../kupa/post.ts";
import { log } from "../logger.ts";
import { renderRightsImage, type RightsRow } from "./image.ts";
import { disputeLines, leagueTeamMap, standingsAttachment } from "./post.ts";
import { FORFEIT_RIGHTS_PER_HALF, POSTPONE_RIGHTS_PER_HALF } from "./validation.ts";

interface LivePayload {
  readonly content: string;
  readonly files: AttachmentBuilder[];
}

/** Kanaldaki canlı mesajı düzenler; yoksa gönderip sabitler ve ID'yi `save` ile saklar. */
async function upsert(guild: Guild, channelId: string | null, messageId: string | null, payload: LivePayload, save: (id: string) => void, what: string, leagueId: number): Promise<void> {
  if (!channelId) return;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.isSendable()) return;
  if (messageId) {
    const existing = await channel.messages.fetch(messageId).catch(() => null);
    if (existing) {
      await existing.edit({ ...payload, attachments: [] }); // eski görsel kalkar
      return;
    }
    log.warn(`${what} mesajı bulunamadı; yeniden gönderiliyor`, { leagueId });
  }
  const sent = await channel.send(payload);
  save(sent.id);
  await sent.pin().catch((err: unknown) => log.warn(`${what} sabitlenemedi (Mesajları Yönet izni?)`, { err, leagueId }));
}

/** Aktif normal lig; kupaların (leagues.cup_id) canlı görselleri kupa/post.ts'te. */
function activeLeague(ctx: AppContext, leagueId: number): League | null {
  const league = findLeagueById(ctx.db, leagueId);
  return league && league.status === "active" && league.cupId === null ? league : null;
}

/** Canlı puan tablosu. Görselde olmayan tek bilgi açık itirazlar; yoksa yalnızca görsel. */
export async function refreshLiveStandings(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  const cupId = findLeagueById(ctx.db, leagueId)?.cupId ?? null;
  if (cupId !== null) {
    // Kupa: canlı grup tablosu + eleme ağacı (kupanın tablo kanalında).
    const warnings = await refreshCupLive(ctx, guild, cupId).catch((err: unknown) => [String(err)]);
    if (warnings.length > 0) log.warn("Kupa canlı görselleri güncellenemedi", { leagueId, cupId, warnings });
    return;
  }
  const league = activeLeague(ctx, leagueId);
  if (!league) return;
  try {
    const png = await standingsAttachment(ctx, league, league.lastPostedRound);
    const payload = { content: disputeLines(ctx, league.id).join("\n"), files: [new AttachmentBuilder(png, { name: "canli-puan-tablosu.png" })] };
    await upsert(guild, league.standingsChannelId, league.liveStandingsMessageId, payload, (id) => setLiveStandingsMessageId(ctx.db, leagueId, id), "Canlı puan tablosu", leagueId);
  } catch (err) {
    log.error("Canlı puan tablosu güncellenemedi", { err, leagueId });
  }
}

/** Ligin şu anki devresi: son paylaşılan haftanın devresi (henüz paylaşım yoksa 1). */
export function currentHalf(ctx: AppContext, league: League): 1 | 2 {
  if (league.lastPostedRound === 0) return 1;
  return listMatches(ctx.db, league.id, league.lastPostedRound)[0]?.half ?? 1;
}

type RightKind = "hukmen" | "ertele";

/** Takımların bu devrede kalan hükmen ya da erteleme hakkı (ad sırasıyla). */
export function rightsRows(ctx: AppContext, league: League, half: 1 | 2, kind: RightKind, names: ReadonlyMap<number, string>): RightsRow[] {
  const per = kind === "hukmen" ? FORFEIT_RIGHTS_PER_HALF : POSTPONE_RIGHTS_PER_HALF;
  return getLeagueTeamIds(ctx.db, league.id)
    .map((teamId) => ({ teamId, left: Math.max(0, per - rightsUsed(ctx.db, league.id, teamId, half, kind)) }))
    .sort((a, b) => (names.get(a.teamId) ?? "").localeCompare(names.get(b.teamId) ?? "", "tr"));
}

/**
 * Canlı hak görselleri (kullanıcı isteği 2026-10-03): ligin hükmen hakları ve erteleme hakları kanallarında (lig kartı → Kanallar →
 * Hak kanalları; isteğe bağlı) birer sabit mesaj; kanal ayarlı değilse o görsel atılmaz.
 */
export async function refreshLiveRights(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  const league = activeLeague(ctx, leagueId);
  if (!league || (!league.forfeitRightsChannelId && !league.postponeRightsChannelId)) return;
  const teams = leagueTeamMap(ctx, league.id, getLeagueTeamIds(ctx.db, league.id));
  const names = new Map([...teams].map(([id, t]) => [id, t.name]));
  const imageTeams = new Map([...teams].map(([id, t]) => [id, { id, name: t.name, logoPath: t.logoPath }]));
  const half = currentHalf(ctx, league);
  const seasonNumber = getSeasonById(ctx.db, league.seasonId)?.number ?? 0;
  const targets = [
    { kind: "hukmen" as const, channelId: league.forfeitRightsChannelId, messageId: league.liveForfeitRightsMessageId, per: FORFEIT_RIGHTS_PER_HALF, what: "Canlı hükmen hakları", file: "hukmen-haklari.png" },
    { kind: "ertele" as const, channelId: league.postponeRightsChannelId, messageId: league.livePostponeRightsMessageId, per: POSTPONE_RIGHTS_PER_HALF, what: "Canlı erteleme hakları", file: "erteleme-haklari.png" },
  ];
  for (const t of targets) {
    if (!t.channelId) continue;
    try {
      const png = await renderRightsImage({ kind: t.kind, leagueName: league.name, seasonNumber, half, perHalf: t.per, rows: rightsRows(ctx, league, half, t.kind, names), teams: imageTeams });
      await upsert(guild, t.channelId, t.messageId, { content: "", files: [new AttachmentBuilder(png, { name: t.file })] }, (id) => setLiveRightsMessageId(ctx.db, leagueId, t.kind, id), t.what, leagueId);
    } catch (err) {
      log.error(`${t.what} güncellenemedi`, { err, leagueId });
    }
  }
}

/** Canlı krallık: krallık kanalında gol / asist / CS kralları (tek mesaj, üç görsel). Henüz istatistik yoksa mesaj atılmaz. */
export async function refreshLiveKings(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  const league = activeLeague(ctx, leagueId);
  if (!league?.kingsChannelId) return;
  try {
    const files = await liveKingsFiles(ctx, league);
    if (files.length === 0) return;
    await upsert(guild, league.kingsChannelId, league.liveKingsMessageId, { content: "", files }, (id) => setLiveKingsMessageId(ctx.db, leagueId, id), "Canlı krallık", leagueId);
  } catch (err) {
    log.error("Canlı krallık güncellenemedi", { err, leagueId });
  }
}

/** Üç canlı mesajın hepsi (sonuç onayı, geri alma, hükmen, erteleme, takım kapatma, günlük paylaşım sonrası). */
export async function refreshLiveBoards(ctx: AppContext, guild: Guild, leagueId: number): Promise<void> {
  await refreshLiveStandings(ctx, guild, leagueId);
  await refreshLiveRights(ctx, guild, leagueId);
  await refreshLiveKings(ctx, guild, leagueId);
}
