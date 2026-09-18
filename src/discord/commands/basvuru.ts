// /basvuru — takım başvurularını yönetir. Yalnızca "Sunucuyu Yönet" izni olanlar görür.
//   /basvuru ac sezon:15   sezonu (yoksa) oluşturur ve başvuruları açar
//   /basvuru kapat         başvuruları kapatır; bekleyenlerin tümü yetkili kanalına düşer
//   /basvuru durum         açık/kapalı, sayılar ve takım adları

import { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { getCurrentSeason, getOrCreateSeason, setApplicationsOpen } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { listApplications } from "../../db/teams.ts";
import { log } from "../../logger.ts";
import { postTeamApplicationToStaff } from "../../takim/staffPost.ts";
import type { SlashCommand } from "../types.ts";

const EPHEMERAL = { flags: MessageFlags.Ephemeral } as const;

export const basvuru: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("basvuru")
    .setDescription("Takım başvurularını yönetir")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName("ac")
        .setDescription("Sezonu başlatır ve takım başvurularını açar")
        .addIntegerOption((opt) =>
          opt.setName("sezon").setDescription("Sezon numarası (örn. 15)").setMinValue(1).setMaxValue(999).setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName("kapat").setDescription("Başvuruları kapatır ve bekleyenleri yetkili kanalına gönderir"),
    )
    .addSubcommand((sub) => sub.setName("durum").setDescription("Başvuru durumunu gösterir"))
    .toJSON(),

  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);

    if (sub === "ac") {
      const number = interaction.options.getInteger("sezon", true);
      const settings = getGuildSettings(ctx.db, guildId);
      if (!settings.staffChannelId) {
        await interaction.reply({ content: "Önce `/ayar yetkili-kanal` ile yetkili kanalını ayarlayın.", ...EPHEMERAL });
        return;
      }
      let season;
      try {
        season = getOrCreateSeason(ctx.db, guildId, number);
      } catch (err) {
        await interaction.reply({ content: (err as Error).message, ...EPHEMERAL });
        return;
      }
      if (season.applicationsOpen) {
        await interaction.reply({ content: `Sezon ${season.number} başvuruları zaten açık.`, ...EPHEMERAL });
        return;
      }
      setApplicationsOpen(ctx.db, season.id, true);
      log.info("Takım başvuruları açıldı", { guildId, season: season.number, by: interaction.user.id });
      await interaction.reply({
        content: `Sezon ${season.number} takım başvuruları **açıldı**. Kanala panel için: \`/panel takim\``,
        ...EPHEMERAL,
      });
      return;
    }

    if (sub === "kapat") {
      const season = getCurrentSeason(ctx.db, guildId);
      if (!season) {
        await interaction.reply({ content: "Henüz sezon yok. Önce `/basvuru ac sezon:<numara>`.", ...EPHEMERAL });
        return;
      }
      // Gönderim ağ işlemi; yanıtı ertele.
      await interaction.deferReply(EPHEMERAL);

      if (season.applicationsOpen) {
        setApplicationsOpen(ctx.db, season.id, false);
        log.info("Takım başvuruları kapatıldı", { guildId, season: season.number, by: interaction.user.id });
      }

      // Kapalıysa bile daha önce gönderilememiş bekleyenler varsa tekrar dener.
      const settings = getGuildSettings(ctx.db, guildId);
      const pending = listApplications(ctx.db, season.id, "pending").filter((a) => a.staffMessageId === null);
      let sent = 0;
      const failed: string[] = [];
      for (const app of pending) {
        const message = await postTeamApplicationToStaff(interaction.guild, ctx, settings, app);
        if (message) sent += 1;
        else failed.push(app.name);
      }

      const lines = [
        `Sezon ${season.number} başvuruları **kapalı**.`,
        `Yetkili kanalına gönderilen: ${sent}`,
        ...(failed.length > 0 ? [`⚠️ Gönderilemeyen: ${failed.join(", ")} — tekrar denemek için \`/basvuru kapat\``] : []),
        ...(pending.length === 0 ? ["Gönderilecek yeni başvuru yoktu."] : []),
      ];
      await interaction.editReply(lines.join("\n"));
      return;
    }

    if (sub === "durum") {
      const season = getCurrentSeason(ctx.db, guildId);
      if (!season) {
        await interaction.reply({ content: "Henüz sezon yok. Önce `/basvuru ac sezon:<numara>`.", ...EPHEMERAL });
        return;
      }
      const apps = listApplications(ctx.db, season.id);
      const byStatus = { pending: [] as string[], approved: [] as string[], rejected: [] as string[] };
      for (const a of apps) byStatus[a.status].push(a.name);
      const lines = [
        `**Sezon ${season.number}** — başvurular ${season.applicationsOpen ? "🟢 açık" : "🔴 kapalı"}`,
        `Bekleyen (${byStatus.pending.length}): ${byStatus.pending.join(", ") || "-"}`,
        `Onaylı (${byStatus.approved.length}): ${byStatus.approved.join(", ") || "-"}`,
        `Reddedilen (${byStatus.rejected.length}): ${byStatus.rejected.join(", ") || "-"}`,
      ];
      await interaction.reply({ content: lines.join("\n").slice(0, 1900), ...EPHEMERAL });
      return;
    }
  },
};
