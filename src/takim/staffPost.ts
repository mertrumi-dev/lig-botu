// Takım başvurusunu yetkili kanalına gönderir (kapanışta toplu, gerekirse tekrar deneme için).

import { AttachmentBuilder, type Guild, type Message } from "discord.js";
import type { GuildSettings } from "../db/settings.ts";
import { getRoster, setTeamStaffMessageId, type TeamApplication } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { buildTeamStaffButtons, buildTeamStaffEmbed, logoAttachmentName } from "./staffMessage.ts";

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
