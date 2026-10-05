// Takım başvurusunu yetkili kanalına gönderir (kapanışta toplu, gerekirse tekrar deneme için) ve gönderilmiş kartı günceller.

import { AttachmentBuilder, type Guild, type Message } from "discord.js";
import { existsSync } from "node:fs";
import { getGuildSettings, type GuildSettings } from "../db/settings.ts";
import { getRoster, setTeamStaffMessageId, type TeamApplication } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { buildTeamStaffButtons, buildTeamStaffEmbed, logoAttachmentName, type TeamDecisionInfo } from "./staffMessage.ts";

export async function postTeamApplicationToStaff(
  guild: Guild,
  ctx: AppContext,
  settings: GuildSettings,
  app: TeamApplication,
): Promise<Message | null> {
  if (!settings.staffChannelId) return null;
  try {
    const channel = await guild.channels.fetch(settings.staffChannelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Yetkili kanalı bulunamadı veya yazılabilir değil", { channelId: settings.staffChannelId });
      return null;
    }
    const roster = getRoster(ctx.db, app.id);
    const logo = new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, app.logoPath), {
      name: logoAttachmentName(app),
    });
    const message = await channel.send({
      embeds: [buildTeamStaffEmbed(app, roster)],
      components: [buildTeamStaffButtons(app.id)],
      files: [logo],
    });
    setTeamStaffMessageId(ctx.db, app.id, message.id);
    return message;
  } catch (err) {
    log.error("Takım başvurusu yetkili kanalına gönderilemedi", { err, appId: app.id });
    return null;
  }
}

/**
 * Gönderilmiş başvuru kartını güncel ad / kadro / rolle yeniden çizer; bekleyen kartın Onayla/Reddet butonları kalır.
 * Yetkili kadro ya da ad/logo düzenlemesinde ve kaptan gönderilmiş başvurusunu düzenleyince. `app` güncel okunmuş olmalı.
 * Kart hiç gönderilmemişse bir şey yapmaz; hata loglanır, dışarı çıkmaz.
 */
export async function refreshTeamStaffCard(guild: Guild, ctx: AppContext, app: TeamApplication, logoChanged: boolean): Promise<void> {
  const { staffChannelId } = getGuildSettings(ctx.db, guild.id);
  if (!staffChannelId || !app.staffMessageId) return;
  try {
    const channel = await guild.channels.fetch(staffChannelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(app.staffMessageId);
    // Onaylı takımda karar bilgisi korunur (onay her zaman onaylayanı da yazar).
    const decision: TeamDecisionInfo | undefined =
      app.status === "approved" && app.decidedBy ? { status: "approved", decidedBy: app.decidedBy, ...(app.roleId ? { roleId: app.roleId } : {}) } : undefined;
    const embed = buildTeamStaffEmbed(app, getRoster(ctx.db, app.id), decision);
    // Logo değiştiyse ek de yenilenir (kartın küçük resmi ek adından gelir).
    const logoPath = uploadAbsolutePath(ctx.config.dataDir, app.logoPath);
    const logo = logoChanged && existsSync(logoPath) ? new AttachmentBuilder(logoPath, { name: logoAttachmentName(app) }) : null;
    await message.edit(logo ? { embeds: [embed], files: [logo], attachments: [] } : { embeds: [embed] });
  } catch (err) {
    log.warn("Takım yetkili kartı güncellenemedi", { err, appId: app.id });
  }
}
