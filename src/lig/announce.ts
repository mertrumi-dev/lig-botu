// Ligin duyuru kanalı (isteğe bağlı; lig kartı → Kanallar): TYL "pl・duyuru" pratiği — takım adı/logo değişikliği, kapanan takım
// yerine yeni takım, lig başlarken "N. Sezon Takımları". Kaptanlar etiketlenir, takım rolü anılır.
// 2026-09-26'dan beri duyurular TYL görseli (gorsel/duyuru.ts) + kısa metin satırı olarak gider; görsel çizilemezse aşağıdaki
// yazılı kartlar (logo küçük resimli) yedek olarak gönderilir. Kanal ayarlı değilse ya da yazılamıyorsa akış durmaz; uyarı metni döner.

import { AttachmentBuilder, EmbedBuilder, roleMention, userMention, type Guild, type MessageCreateOptions } from "discord.js";
import { existsSync } from "node:fs";
import type { League } from "../db/leagues.ts";
import { findActiveByUser } from "../db/players.ts";
import { findApplicationById, type TeamApplication } from "../db/teams.ts";
import { renderSeasonTeamsImage, renderTeamChangeImage, type CardTeam } from "../gorsel/duyuru.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { logoAttachmentName } from "../takim/staffMessage.ts";

const FOOTER = "TYL Lig Botu";

export interface AnnouncedTeam {
  readonly name: string;
  readonly roleId: string | null;
  readonly captainIds: readonly string[];
}

function mentions(team: AnnouncedTeam): string {
  return [...team.captainIds.map(userMention), ...(team.roleId ? [roleMention(team.roleId)] : [])].join(" ");
}

/** "Eski takımı adını ve logosunu Yeni olarak güncellemiştir." (saf) */
export function buildTeamRenamedAnnouncement(oldName: string, team: AnnouncedTeam, changed: { name: boolean; logo: boolean }, logoAttachment: string | null) {
  const what = changed.name && changed.logo ? "takım adını ve logosunu" : changed.name ? "takım adını" : "logosunu";
  const line = changed.name ? `**${oldName}** ${what} **${team.name}** olarak güncellemiştir.` : `**${team.name}** ${what} güncellemiştir.`;
  const embed = new EmbedBuilder().setColor(UI_COLORS.info).setTitle("📢 Takım güncellemesi").setDescription(line).setFooter({ text: FOOTER }).setTimestamp();
  if (logoAttachment) embed.setThumbnail(`attachment://${logoAttachment}`);
  return { content: mentions(team), embeds: [embed] };
}

/** "Kapanan takımı yerine Yeni takımı Lig'e dahil olmuştur." (saf) */
export function buildTeamReplacedAnnouncement(leagueName: string, closedName: string, team: AnnouncedTeam, logoAttachment: string | null) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle("📢 Lige yeni takım")
    .setDescription(`**${closedName}** takımı yerine **${team.name}** takımı **${leagueName}** ligine dahil olmuştur.`)
    .setFooter({ text: FOOTER })
    .setTimestamp();
  if (logoAttachment) embed.setThumbnail(`attachment://${logoAttachment}`);
  return { content: mentions(team), embeds: [embed] };
}

/** Lig başlarken: "Lig — N. Sezon Takımları" + her takımın kaptanları; içerik tüm takım rollerini anar. (saf) */
export function buildSeasonTeamsAnnouncement(leagueName: string, seasonNumber: number, teams: readonly AnnouncedTeam[]) {
  const lines = teams.map((t) => `• **${t.name}** — ${t.captainIds.length > 0 ? t.captainIds.map(userMention).join(" · ") : "kaptan yok"}`);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🏆 ${leagueName} — ${seasonNumber}. Sezon Takımları`)
    .setDescription([`${teams.length} takım bu sezon ligde. Başarılar!`, "", ...lines].join("\n").slice(0, 4000))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return { content: teams.map((t) => t.roleId).filter((r): r is string => r !== null).map(roleMention).join(" "), embeds: [embed] };
}

/** Takım logosunu duyuruya eklenecek dosya olarak hazırlar (dosya yoksa null). */
export function logoFile(ctx: AppContext, app: TeamApplication): { file: AttachmentBuilder; name: string } | null {
  const path = uploadAbsolutePath(ctx.config.dataDir, app.logoPath);
  if (!existsSync(path)) return null;
  const name = logoAttachmentName(app);
  return { file: new AttachmentBuilder(path, { name }), name };
}

/** Ligin duyuru kanalına yazar; uyarı metni döner (null → tamam). */
export async function postAnnouncement(ctx: AppContext, guild: Guild, league: Pick<League, "name" | "announceChannelId">, payload: MessageCreateOptions): Promise<string | null> {
  const { announceChannelId } = league;
  if (!announceChannelId) return `${league.name} için duyuru kanalı ayarlı değil (lig kartı → Kanallar); duyuru atılmadı.`;
  try {
    const channel = await guild.channels.fetch(announceChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return `Duyuru kanalı bulunamadı ya da bot yazamıyor (<#${announceChannelId}>).`;
    await channel.send(payload);
    return null;
  } catch (err) {
    log.error("Duyuru gönderilemedi", { err, announceChannelId });
    return `Duyuru kanalına yazılamadı (<#${announceChannelId}>); izinleri kontrol edin.`;
  }
}

// ---------------------------------------------------------------- Görsel duyurular

function cardTeamOf(ctx: AppContext, app: Pick<TeamApplication, "name" | "logoPath">): CardTeam {
  const path = uploadAbsolutePath(ctx.config.dataDir, app.logoPath);
  return { name: app.name, logoPath: existsSync(path) ? path : null };
}

function captainName(ctx: AppContext, guildId: string, userId: string): string {
  return findActiveByUser(ctx.db, guildId, userId)?.gameName ?? "?";
}

async function withImage(render: () => Promise<Buffer>, fileName: string, content: string, fallback: () => MessageCreateOptions, what: string): Promise<MessageCreateOptions> {
  try {
    return { content, files: [new AttachmentBuilder(await render(), { name: fileName })] };
  } catch (err) {
    log.error(`${what} görseli çizilemedi; yazılı karta düşülüyor`, { err });
    return fallback();
  }
}

/** Takım adı / logo güncellemesi duyurusu (yeni logo büyük, ad değişikliği şeritte). */
export async function teamRenamedPayload(ctx: AppContext, leagueName: string, seasonNumber: number | null, oldName: string, app: TeamApplication, team: AnnouncedTeam, changed: { name: boolean; logo: boolean }): Promise<MessageCreateOptions> {
  const what = changed.name && changed.logo ? "adını ve logosunu" : changed.name ? "adını" : "logosunu";
  const headline = changed.name ? `${oldName} → ${team.name}` : `${team.name} logosunu güncelledi`;
  const line = changed.name ? `📢 **${oldName}** takım ${what} **${team.name}** olarak güncellemiştir.` : `📢 **${team.name}** ${what} güncellemiştir.`;
  return withImage(
    () => renderTeamChangeImage({ leagueName, seasonNumber, title: "TAKIM GÜNCELLEMESİ", chip: upperTR(leagueName), from: null, to: cardTeamOf(ctx, app), headline, lines: [changed.name && changed.logo ? "Takım adı ve logosu değişti" : changed.name ? "Takım adı değişti" : "Takım logosu değişti"] }),
    `takim-guncelleme-${app.id}.png`,
    [mentions(team), line].filter(Boolean).join("\n"),
    () => {
      const logo = logoFile(ctx, app);
      return { ...buildTeamRenamedAnnouncement(oldName, team, changed, logo?.name ?? null), files: logo ? [logo.file] : [] };
    },
    "Takım güncellemesi",
  );
}

/** Takım geçir duyurusu: kapanan takım (soluk) → yeni takım. */
export async function teamReplacedPayload(ctx: AppContext, leagueName: string, seasonNumber: number | null, closed: TeamApplication, app: TeamApplication, team: AnnouncedTeam): Promise<MessageCreateOptions> {
  return withImage(
    () => renderTeamChangeImage({ leagueName, seasonNumber, title: "LİGE YENİ TAKIM", chip: upperTR(leagueName), from: cardTeamOf(ctx, closed), to: cardTeamOf(ctx, app), headline: `${team.name} lige dahil oldu`, lines: [`${closed.name} takımının yerini, puanını ve kalan maçlarını devraldı`] }),
    `lige-yeni-takim-${app.id}.png`,
    [mentions(team), `📢 **${closed.name}** takımı yerine **${team.name}** takımı **${leagueName}** ligine dahil olmuştur.`].filter(Boolean).join("\n"),
    () => {
      const logo = logoFile(ctx, app);
      return { ...buildTeamReplacedAnnouncement(leagueName, closed.name, team, logo?.name ?? null), files: logo ? [logo.file] : [] };
    },
    "Takım geçir",
  );
}

/** Lig başlarken "N. Sezon Takımları": logolar + kaptanlar; içerik tüm takım rollerini anar. */
export async function seasonTeamsPayload(ctx: AppContext, guildId: string, leagueName: string, seasonNumber: number, teams: ReadonlyArray<AnnouncedTeam & { readonly id: number }>): Promise<MessageCreateOptions> {
  const roles = teams.map((t) => t.roleId).filter((r): r is string => r !== null).map(roleMention).join(" ");
  return withImage(
    () =>
      renderSeasonTeamsImage({
        leagueName,
        seasonNumber,
        teams: teams.map((t) => {
          const app = findApplicationById(ctx.db, t.id);
          return { ...(app ? cardTeamOf(ctx, app) : { name: t.name, logoPath: null }), captains: t.captainIds.map((id) => captainName(ctx, guildId, id)) };
        }),
      }),
    `sezon-${seasonNumber}-takimlari.png`,
    [roles, `🏆 **${leagueName} — ${seasonNumber}. Sezon Takımları** · ${teams.length} takım. Başarılar!`].filter(Boolean).join("\n"),
    () => buildSeasonTeamsAnnouncement(leagueName, seasonNumber, teams),
    "Sezon takımları",
  );
}

const upperTR = (s: string) => s.toLocaleUpperCase("tr-TR");
