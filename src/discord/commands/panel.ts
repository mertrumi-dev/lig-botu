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
import { getGuildSettings } from "../../db/settings.ts";
import { log } from "../../logger.ts";
import { KAYIT_IDS } from "../../kayit/staffMessage.ts";
import type { SlashCommand } from "../types.ts";

export const panel: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Butonlu panel mesajları")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) => sub.setName("kayit").setDescription("Bu kanala 'Lige Kayıt Ol' panelini atar"))
    .toJSON(),

  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand(true);
    if (sub !== "kayit") return;

    const channel = interaction.channel;
    if (!channel || !channel.isSendable()) {
      await interaction.reply({ content: "Bu kanala mesaj gönderemiyorum.", flags: MessageFlags.Ephemeral });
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
