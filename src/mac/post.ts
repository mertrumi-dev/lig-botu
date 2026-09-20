// Maç sonucunu sonuç kanalına yayınlar: kullanıcının formatı (takım emojili başlık, oyuncu satırları) + altına çizgi görseli.
// Takım emojisi yoksa ve bot "İfadeleri Yönet" iznine sahipse takım logosundan sunucu emojisi oluşturur (bir kez).
// Hem yetkili onayında (mac.ts) hem hükmen / süre sonu 0-0 durumlarında (scheduler) kullanılır.

import { AttachmentBuilder, PermissionFlagsBits, type Guild } from "discord.js";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AppContext } from "../discord/types.ts";
import { getGuildSettings, type GuildSettings } from "../db/settings.ts";
import type { StatRow } from "../db/reports.ts";
import { findApplicationById, setTeamEmojiId, type TeamApplication } from "../db/teams.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { DEFAULT_EMOJIS, formatResultMessage, type ResultEmojis } from "./format.ts";

const DIVIDER = fileURLToPath(new URL("../../assets/brand/sonuc-cizgi.png", import.meta.url));
const EMOJI_MAX_BYTES = 256 * 1024; // Discord emoji sınırı

export function resultEmojis(settings: GuildSettings): ResultEmojis {
  return {
    goal: settings.goalEmoji ?? DEFAULT_EMOJIS.goal,
    assist: settings.assistEmoji ?? DEFAULT_EMOJIS.assist,
    cs: settings.csEmoji ?? DEFAULT_EMOJIS.cs,
  };
}

/** Discord emoji adı: 2-32 karakter, harf/rakam/alt çizgi. Türkçe harfler sadeleştirilir. */
export function emojiName(teamName: string, teamId: number): string {
  const map: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", İ: "i", Ö: "o", Ş: "s", Ü: "u" };
  const base = teamName
    .split("")
    .map((ch) => map[ch] ?? ch)
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return `${base.length >= 2 ? base : "takim"}_${teamId}`;
}

/** Takımın sunucu emojisi "<:ad:id>"; yoksa logodan oluşturmayı dener; olmazsa null. Sonuç veritabanına yazılır. */
export async function ensureTeamEmoji(ctx: AppContext, guild: Guild, app: TeamApplication): Promise<string | null> {
  if (app.emojiId) {
    const existing = guild.emojis.cache.get(app.emojiId) ?? (await guild.emojis.fetch(app.emojiId).catch(() => null));
    if (existing) return existing.toString();
    setTeamEmojiId(ctx.db, app.id, null); // sunucudan silinmiş
  }
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) return null;
  const path = uploadAbsolutePath(ctx.config.dataDir, app.logoPath);
  if (!existsSync(path) || statSync(path).size > EMOJI_MAX_BYTES) return null;
  try {
    const emoji = await guild.emojis.create({ attachment: path, name: emojiName(app.name, app.id), reason: `Takım emojisi: ${app.name}` });
    setTeamEmojiId(ctx.db, app.id, emoji.id);
    log.info("Takım emojisi oluşturuldu", { teamId: app.id, emojiId: emoji.id });
    return emoji.toString();
  } catch (err) {
    log.warn("Takım emojisi oluşturulamadı", { err, teamId: app.id });
    return null;
  }
}

export interface DecidedMatch {
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly stats: readonly StatRow[];
  readonly note?: string;
}

export interface ResultPost {
  readonly warning: string | null;
  /** Gönderilen / düzenlenen mesajın ID'si (yeniden onayda düzenlemek için) */
  readonly messageId: string | null;
}

/** Sonucu ligin sonuç kanalına yazar; `editMessageId` verilmişse (yeniden onay) o mesajı düzenler, bulunamazsa yeni atar. */
export async function postResultMessage(ctx: AppContext, guild: Guild, resultsChannelId: string | null, m: DecidedMatch, editMessageId: string | null = null): Promise<ResultPost> {
  if (!resultsChannelId) return { warning: "Ligin maç sonuçları kanalı ayarlı değil (lig kartı → Kanallar); sonuç kanala yayınlanmadı.", messageId: null };
  const settings = getGuildSettings(ctx.db, guild.id);
  try {
    const channel = await guild.channels.fetch(resultsChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { warning: "Maç sonuçları kanalı bulunamadı ya da bot yazamıyor.", messageId: null };
    const homeApp = findApplicationById(ctx.db, m.homeTeamId);
    const awayApp = findApplicationById(ctx.db, m.awayTeamId);
    const content = formatResultMessage({
      home: { name: homeApp?.name ?? `#${m.homeTeamId}`, emoji: homeApp ? await ensureTeamEmoji(ctx, guild, homeApp) : null, score: m.homeScore, stats: m.stats.filter((s) => s.teamId === m.homeTeamId) },
      away: { name: awayApp?.name ?? `#${m.awayTeamId}`, emoji: awayApp ? await ensureTeamEmoji(ctx, guild, awayApp) : null, score: m.awayScore, stats: m.stats.filter((s) => s.teamId === m.awayTeamId) },
      emojis: resultEmojis(settings),
      ...(m.note ? { note: m.note } : {}),
    });
    const files = existsSync(DIVIDER) ? [new AttachmentBuilder(DIVIDER, { name: "tpl-cizgi.png" })] : [];
    if (editMessageId) {
      const existing = await channel.messages.fetch(editMessageId).catch(() => null);
      if (existing) {
        await existing.edit({ content }); // çizgi görseli mesajda zaten ekli
        return { warning: null, messageId: existing.id };
      }
      log.warn("Sonuç mesajı bulunamadı (silinmiş olabilir); yeniden gönderiliyor", { editMessageId });
    }
    const sent = await channel.send({ content, files });
    return { warning: null, messageId: sent.id };
  } catch (err) {
    log.error("Maç sonucu kanala yayınlanamadı", { err, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId });
    return { warning: "Sonuç, maç sonuçları kanalına yayınlanamadı (izinleri kontrol edin).", messageId: null };
  }
}
