// /basvuru — takım başvurularını yönetir. Yalnızca "Sunucuyu Yönet" izni olanlar görür; cevaplar kanalda herkese açıktır.
//   /basvuru ac sezon:15   sezonu (yoksa) oluşturur ve başvuruları açar
//   /basvuru kapat         başvuruları kapatır; bekleyenlerin tümü yetkili kanalına düşer
//   /basvuru durum         açık/kapalı, sayılar ve takım adları

import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { getCurrentSeason, getOrCreateSeason, setApplicationsOpen } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { listApplications } from "../../db/teams.ts";
import { log } from "../../logger.ts";
import { postTeamApplicationToStaff } from "../../takim/staffPost.ts";
import { audit } from "../audit.ts";
import type { SlashCommand } from "../types.ts";
import { UI_COLORS, msg, ui, withWarnings } from "../ui.ts";

const NO_SEASON = msg.error("Henüz sezon yok. Önce `/basvuru ac sezon:<numara>` ile sezonu başlatın.", "Sezon bulunamadı");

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
        await interaction.reply(msg.error("Önce yetkili panelindeki **Kanal Ayarla** ile yetkili kanalını seçin.", "Yetkili kanalı yok"));
        return;
      }
      let season;
      try {
        season = getOrCreateSeason(ctx.db, guildId, number);
      } catch (err) {
        await interaction.reply(msg.error((err as Error).message, "Sezon açılamadı"));
        return;
      }
      if (season.applicationsOpen) {
        await interaction.reply(msg.info(`Sezon ${season.number}`, "Takım başvuruları zaten **açık**."));
        return;
      }
      setApplicationsOpen(ctx.db, season.id, true);
      log.info("Takım başvuruları açıldı", { guildId, season: season.number, by: interaction.user.id });
      await interaction.reply(
        msg.success(
          `Sezon ${season.number} takım başvuruları açıldı`,
          "Kaptanlar artık başvuru yapabilir ve kapanışa kadar düzenleyebilir.\nKanala buton eklemek için: `/panel takim`",
        ),
      );
      await audit(ctx, interaction.guild, {
        action: "Takım başvuruları açıldı",
        actorId: interaction.user.id,
        kind: "success",
        lines: [`**Sezon:** ${season.number}`],
      });
      return;
    }

    if (sub === "kapat") {
      const season = getCurrentSeason(ctx.db, guildId);
      if (!season) return void (await interaction.reply(NO_SEASON));

      // Gönderim ağ işlemi; yanıtı ertele (herkese açık).
      await interaction.deferReply();

      const wasOpen = season.applicationsOpen;
      if (wasOpen) {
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

      const embed = ui
        .success(`Sezon ${season.number} takım başvuruları kapatıldı`, "Yeni başvuru ve düzenleme artık yapılamaz.")
        .addFields({
          name: "Yetkili kanalına gönderilen",
          value: pending.length === 0 ? "Gönderilecek yeni başvuru yoktu." : `${sent} başvuru`,
        });
      withWarnings(embed, failed.length > 0 ? [`Gönderilemeyen: ${failed.join(", ")} — tekrar denemek için \`/basvuru kapat\``] : []);
      await interaction.editReply({ embeds: [embed] });
      await audit(ctx, interaction.guild, {
        action: wasOpen ? "Takım başvuruları kapatıldı" : "Bekleyen takım başvuruları yeniden gönderildi",
        actorId: interaction.user.id,
        lines: [
          `**Sezon:** ${season.number}`,
          `**Yetkili kanalına gönderilen:** ${sent} başvuru`,
          ...(failed.length > 0 ? [`⚠️ Gönderilemeyen: ${failed.join(", ")}`] : []),
        ],
      });
      return;
    }

    if (sub === "durum") {
      const season = getCurrentSeason(ctx.db, guildId);
      if (!season) return void (await interaction.reply(NO_SEASON));

      const apps = listApplications(ctx.db, season.id);
      const byStatus = { pending: [] as string[], approved: [] as string[], rejected: [] as string[] };
      for (const a of apps) byStatus[a.status].push(a.name);
      const list = (names: string[]) => (names.length > 0 ? names.map((n) => `• ${n}`).join("\n") : "—").slice(0, 1024);

      const embed = ui
        .info(`📋 Sezon ${season.number} — Takım Başvuruları`)
        .setColor(season.applicationsOpen ? UI_COLORS.success : UI_COLORS.neutral)
        .setDescription(season.applicationsOpen ? "🟢 Başvurular **açık**" : "🔴 Başvurular **kapalı**")
        .addFields(
          { name: `⏳ Bekleyen (${byStatus.pending.length})`, value: list(byStatus.pending), inline: true },
          { name: `✅ Onaylı (${byStatus.approved.length})`, value: list(byStatus.approved), inline: true },
          { name: `❌ Reddedilen (${byStatus.rejected.length})`, value: list(byStatus.rejected), inline: true },
        );
      await interaction.reply({ embeds: [embed] });
      return;
    }
  },
};
