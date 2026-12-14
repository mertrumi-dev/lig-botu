import { AttachmentBuilder, PermissionFlagsBits, type Guild } from "discord.js";
import { existsSync, statSync } from "node:fs";
import type { AppContext } from "../discord/types.ts";
import { renderMatchCardImage, type StatLine } from "../gorsel/mackart.ts";
import { renderDivider } from "../gorsel/tyl.ts";
import { findLeagueById } from "../db/leagues.ts";
import { roundChip } from "../kupa/label.ts";
import { getSeasonById } from "../db/seasons.ts";
import { getGuildSettings, type GuildSettings } from "../db/settings.ts";
import type { StatRow } from "../db/reports.ts";
import { findApplicationById, setTeamEmojiId, type TeamApplication } from "../db/teams.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { DEFAULT_EMOJIS, formatResultMessage, type ResultEmojis } from "./format.ts";
import { ownGoals } from "./validation.ts";

const EMOJI_MAX_BYTES = 256 * 1024;

export function resultEmojis(settings: GuildSettings): ResultEmojis {
  return {
    goal: settings.goalEmoji ?? DEFAULT_EMOJIS.goal,
    assist: settings.assistEmoji ?? DEFAULT_EMOJIS.assist,
    cs: settings.csEmoji ?? DEFAULT_EMOJIS.cs,
  };
}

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

export async function ensureTeamEmoji(ctx: AppContext, guild: Guild, app: TeamApplication): Promise<string | null> {
  if (app.emojiId) {
    const existing = guild.emojis.cache.get(app.emojiId) ?? (await guild.emojis.fetch(app.emojiId).catch(() => null));
    if (existing) return existing.toString();
    setTeamEmojiId(ctx.db, app.id, null);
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
  readonly leagueId: number;

  readonly round: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly stats: readonly StatRow[];
  readonly note?: string;
}

export interface ResultPost {
  readonly warning: string | null;

  readonly messageId: string | null;
}

export async function postResultMessage(ctx: AppContext, guild: Guild, resultsChannelId: string | null, m: DecidedMatch, editMessageId: string | null = null): Promise<ResultPost> {
  if (!resultsChannelId) return { warning: "Ligin maç sonuçları kanalı ayarlı değil (lig kartı → Kanallar); sonuç kanala yayınlanmadı.", messageId: null };
  const settings = getGuildSettings(ctx.db, guild.id);
  try {
    const channel = await guild.channels.fetch(resultsChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { warning: "Maç sonuçları kanalı bulunamadı ya da bot yazamıyor.", messageId: null };
    const homeApp = findApplicationById(ctx.db, m.homeTeamId);
    const awayApp = findApplicationById(ctx.db, m.awayTeamId);
    const homeName = homeApp?.name ?? `#${m.homeTeamId}`;
    const awayName = awayApp?.name ?? `#${m.awayTeamId}`;
    const homeEmoji = homeApp ? await ensureTeamEmoji(ctx, guild, homeApp) : null;
    const awayEmoji = awayApp ? await ensureTeamEmoji(ctx, guild, awayApp) : null;
    let payload: { content: string; files: AttachmentBuilder[] };
    try {
      const png = await renderResultImage(ctx, m, homeApp, awayApp);
      const line = `${homeName}${homeEmoji ? ` ${homeEmoji}` : ""} **${m.homeScore} – ${m.awayScore}** ${awayEmoji ? `${awayEmoji} ` : ""}${awayName}${m.note ? ` · ${m.note}` : ""}`;
      payload = { content: line, files: [new AttachmentBuilder(png, { name: `mac-sonucu-${m.homeTeamId}-${m.awayTeamId}.png` })] };
    } catch (err) {
      log.error("Maç sonucu görseli çizilemedi; yazılı formata düşülüyor", { err, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId });
      const content = formatResultMessage({
        home: { name: homeName, emoji: homeEmoji, score: m.homeScore, stats: m.stats.filter((s) => s.teamId === m.homeTeamId) },
        away: { name: awayName, emoji: awayEmoji, score: m.awayScore, stats: m.stats.filter((s) => s.teamId === m.awayTeamId) },
        emojis: resultEmojis(settings),
        ...(m.note ? { note: m.note } : {}),
      });
      payload = { content, files: [new AttachmentBuilder(renderDivider(), { name: "tyl-cizgi.png" })] };
    }
    if (editMessageId) {
      const existing = await channel.messages.fetch(editMessageId).catch(() => null);
      if (existing) {
        await existing.edit({ ...payload, attachments: [] });
        return { warning: null, messageId: existing.id };
      }
      log.warn("Sonuç mesajı bulunamadı (silinmiş olabilir); yeniden gönderiliyor", { editMessageId });
    }
    const sent = await channel.send(payload);
    return { warning: null, messageId: sent.id };
  } catch (err) {
    log.error("Maç sonucu kanala yayınlanamadı", { err, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId });
    return { warning: "Sonuç, maç sonuçları kanalına yayınlanamadı (izinleri kontrol edin).", messageId: null };
  }
}

export function resultStatLines(score: number, stats: readonly StatRow[]): StatLine[] {
  const lines: StatLine[] = stats.filter((s) => s.goals + s.assists + s.cleanSheets > 0).map((s) => ({ name: s.gameName, goals: s.goals, assists: s.assists, cs: s.cleanSheets }));
  const kk = ownGoals(score, stats.reduce((a, s) => a + s.goals, 0));
  if (kk > 0) lines.push({ name: "KK (kendi kalesine)", goals: kk, assists: 0, cs: 0 });
  return lines;
}

async function renderResultImage(ctx: AppContext, m: DecidedMatch, homeApp: TeamApplication | null, awayApp: TeamApplication | null): Promise<Buffer> {
  const league = findLeagueById(ctx.db, m.leagueId);
  const leagueName = league?.name ?? "TYL";
  const team = (app: TeamApplication | null, id: number) => ({ name: app?.name ?? `#${id}`, logoPath: app?.logoPath ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null });
  const winner = m.homeScore > m.awayScore ? "home" : m.awayScore > m.homeScore ? "away" : null;
  return renderMatchCardImage({
    title: "MAÇ SONUCU",
    chip: `${leagueName} · ${roundChip(ctx.db, m.leagueId, m.round)}`,
    leagueName,
    seasonNumber: league ? (getSeasonById(ctx.db, league.seasonId)?.number ?? null) : null,
    home: team(homeApp, m.homeTeamId),
    away: team(awayApp, m.awayTeamId),
    center: { kicker: m.note ? "SONUÇ" : "MAÇ SONU", big: `${m.homeScore} - ${m.awayScore}`, tone: m.note ? "off" : "hot" },
    highlight: winner,
    ...(m.note
      ? { note: m.note }
      : { stats: { home: resultStatLines(m.homeScore, m.stats.filter((s) => s.teamId === m.homeTeamId)), away: resultStatLines(m.awayScore, m.stats.filter((s) => s.teamId === m.awayTeamId)) } }),
  });
}

