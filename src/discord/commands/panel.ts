// /panel — butonlu panel mesajlarını kanala atar. Yalnızca "Sunucuyu Yönet" izni olanlar görür.
//   /panel kayit   bulunulan kanala "Lige Kayıt Ol" butonu

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { getCurrentSeason } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { KAYIT_IDS } from "../../kayit/staffMessage.ts";
import { log } from "../../logger.ts";
import { TAKIM_IDS } from "../../takim/staffMessage.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../../takim/validation.ts";
import type { SlashCommand } from "../types.ts";

export const panel: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Butonlu panel mesajları")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) => sub.setName("kayit").setDescription("Bu kanala 'Lige Kayıt Ol' panelini atar"))
    .addSubcommand((sub) => sub.setName("takim").setDescription("Bu kanala 'Takım Başvurusu Yap' panelini atar"))
    .toJSON(),

  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand(true);

    const channel = interaction.channel;
    if (!channel || !channel.isSendable()) {
      await interaction.reply({ content: "Bu kanala mesaj gönderemiyorum.", flags: MessageFlags.Ephemeral });
      return;
    }

    if (sub === "takim") {
      const season = getCurrentSeason(ctx.db, interaction.guildId);
      const embed = new EmbedBuilder()
        .setTitle(season ? `Sezon ${season.number} — Takım Başvurusu` : "Takım Başvurusu")
        .setDescription(
          [
            "**Takım Başvurusu Yap** butonuna bas; takım adını, logonu ve kadronu tek formda gir.",
            "",
            `• Kadro: C1 kaptan + C2 kaptan + ${TEAM_SIZE_MIN - 2}-${TEAM_SIZE_MAX - 2} oyuncu (toplam ${TEAM_SIZE_MIN}-${TEAM_SIZE_MAX} kişi)`,
            "• Herkes lige **kayıtlı** olmalı; bir oyuncu yalnızca **bir** takımda olabilir",
            "• Başvuruyu C1 veya C2 kaptan gönderir; kapanışa kadar **Başvurumu Düzenle** ile değiştirebilir",
            "• Başvurular kapandığında hepsi yetkili onayına gider",
          ].join("\n"),
        )
        .setColor(0x3498db);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(TAKIM_IDS.apply).setLabel("Takım Başvurusu Yap").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(TAKIM_IDS.edit).setLabel("Başvurumu Düzenle").setStyle(ButtonStyle.Secondary),
      );
      await channel.send({ embeds: [embed], components: [row] });
      log.info("Takım paneli gönderildi", { channelId: channel.id, by: interaction.user.id });
      const warning = season?.applicationsOpen
        ? ""
        : "\n⚠️ Başvurular şu an kapalı; `/basvuru ac sezon:<numara>` yapılana kadar buton çalışmaz.";
      await interaction.reply({ content: `Takım paneli gönderildi.${warning}`, flags: MessageFlags.Ephemeral });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("Lige Kayıt")
      .setDescription(
        [
          "Ligde oynayabilmek için önce kayıt olmalısın.",
          "",
          "**Lige Kayıt Ol** butonuna bas; oyun içi ismini, `#` ile başlayan oyun içi ID'ni ve profil resmini gir.",
          "Kaydın yetkililer tarafından onaylandığında haber verilir.",
          "",
          "⚠️ İsim ve ID sonradan değiştirilemez; doğru girdiğinden emin ol.",
        ].join("\n"),
      )
      .setColor(0x2ecc71);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(KAYIT_IDS.apply).setLabel("Lige Kayıt Ol").setStyle(ButtonStyle.Success),
    );

    await channel.send({ embeds: [embed], components: [row] });
    log.info("Kayıt paneli gönderildi", { channelId: channel.id, by: interaction.user.id });

    const settings = getGuildSettings(ctx.db, interaction.guildId);
    const warning = settings.staffChannelId
      ? ""
      : "\n⚠️ Yetkili kanalı henüz ayarlanmadı; `/ayar yetkili-kanal` yapılana kadar kayıt butonu çalışmaz.";
    await interaction.reply({ content: `Kayıt paneli gönderildi.${warning}`, flags: MessageFlags.Ephemeral });
  },
};
