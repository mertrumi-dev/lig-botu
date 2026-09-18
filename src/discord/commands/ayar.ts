// /ayar — botun sunucu ayarları. Yalnızca "Sunucuyu Yönet" izni olanlar görür; cevaplar kanalda herkese açıktır.
//   /ayar yetkili-kanal kanal:#...   kayıt ve takım başvurularının düşeceği kanal
//   /ayar yetkili-rol rol:@...        onay/red yapabilecek rol (yöneticiler her zaman yapabilir)
//   /ayar kayitli-rol rol:@...        onaylanan oyuncuya verilecek rol
//   /ayar log-kanal kanal:#...        yetkili işlemlerinin (denetim kaydı) düşeceği kanal
//   /ayar goster                      mevcut ayarlar
// Her ayar değişikliği log kanalına da düşer.

import {
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  roleMention,
  type Role,
} from "discord.js";
import { getGuildSettings, setGuildSetting, type GuildSettings } from "../../db/settings.ts";
import { log } from "../../logger.ts";
import { audit } from "../audit.ts";
import type { SlashCommand } from "../types.ts";
import { ui, withWarnings } from "../ui.ts";

const STAFF_CHANNEL_NEEDS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
];
const LOG_CHANNEL_NEEDS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

function roleWarnings(role: Role): string[] {
  const warnings: string[] = [];
  const botMember = role.guild.members.me;
  if (role.managed) warnings.push("Bu rol bir entegrasyona ait (bot/booster rolü); bot bunu üyelere veremez.");
  if (botMember && role.position >= botMember.roles.highest.position) {
    warnings.push(
      "Bu rol, botun rolünün üstünde veya aynı seviyede. Sunucu Ayarları → Roller'den botun rolünü bu rolün üstüne taşıyın; yoksa bot rolü veremez.",
    );
  }
  return warnings;
}

function settingsFields(s: GuildSettings) {
  return [
    { name: "Yetkili kanalı", value: s.staffChannelId ? channelMention(s.staffChannelId) : "— ayarlanmadı", inline: true },
    { name: "Yetkili rolü", value: s.staffRoleId ? roleMention(s.staffRoleId) : "— yalnızca yöneticiler", inline: true },
    { name: "Kayıtlı oyuncu rolü", value: s.registeredRoleId ? roleMention(s.registeredRoleId) : "— ayarlanmadı", inline: true },
    { name: "Log kanalı", value: s.logChannelId ? channelMention(s.logChannelId) : "— ayarlanmadı", inline: true },
  ];
}

export const ayar: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("ayar")
    .setDescription("Bot ayarları")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName("yetkili-kanal")
        .setDescription("Kayıt ve takım başvurularının düşeceği yetkili kanalını ayarlar")
        .addChannelOption((opt) =>
          opt
            .setName("kanal")
            .setDescription("Yetkili kanalı")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("yetkili-rol")
        .setDescription("Onay/red yapabilecek yetkili rolünü ayarlar")
        .addRoleOption((opt) => opt.setName("rol").setDescription("Yetkili rolü").setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName("kayitli-rol")
        .setDescription("Kaydı onaylanan oyuncuya verilecek rolü ayarlar")
        .addRoleOption((opt) => opt.setName("rol").setDescription("Kayıtlı oyuncu rolü").setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName("log-kanal")
        .setDescription("Yetkili işlemlerinin kaydının düşeceği log kanalını ayarlar")
        .addChannelOption((opt) =>
          opt.setName("kanal").setDescription("Log kanalı").addChannelTypes(ChannelType.GuildText).setRequired(true),
        ),
    )
    .addSubcommand((sub) => sub.setName("goster").setDescription("Mevcut ayarları gösterir"))
    .toJSON(),

  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);

    if (sub === "goster") {
      const embed = ui.info("⚙️ Bot Ayarları").addFields(settingsFields(getGuildSettings(ctx.db, guildId)));
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (sub === "yetkili-kanal" || sub === "log-kanal") {
      const channel = interaction.options.getChannel("kanal", true, [ChannelType.GuildText]);
      const me = interaction.guild.members.me;
      const needs = sub === "yetkili-kanal" ? STAFF_CHANNEL_NEEDS : LOG_CHANNEL_NEEDS;
      const missing = me ? needs.filter((p) => !channel.permissionsFor(me).has(p)) : [];
      const key = sub === "yetkili-kanal" ? "staffChannelId" : "logChannelId";
      setGuildSetting(ctx.db, guildId, key, channel.id);
      log.info("Ayar güncellendi", { guildId, key, by: interaction.user.id });

      const embed =
        sub === "yetkili-kanal"
          ? ui.success("Yetkili kanalı ayarlandı", `Kayıt ve takım başvuruları ${channelMention(channel.id)} kanalına düşecek.`)
          : ui.success("Log kanalı ayarlandı", `Yetkili işlemlerinin kaydı ${channelMention(channel.id)} kanalına düşecek.`);
      withWarnings(
        embed,
        missing.length > 0
          ? [
              sub === "yetkili-kanal"
                ? "Botun bu kanalda görme/yazma/dosya ekleme izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa başvurular buraya düşmez."
                : "Botun bu kanalda görme/yazma izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa kayıtlar buraya düşmez.",
            ]
          : [],
      );
      await interaction.reply({ embeds: [embed] });
      await audit(ctx, interaction.guild, {
        action: "Ayar değiştirildi",
        actorId: interaction.user.id,
        lines: [`**${sub === "yetkili-kanal" ? "Yetkili kanalı" : "Log kanalı"}:** ${channelMention(channel.id)}`],
      });
      return;
    }

    if (sub === "yetkili-rol" || sub === "kayitli-rol") {
      const role = interaction.options.getRole("rol", true);
      const key = sub === "yetkili-rol" ? "staffRoleId" : "registeredRoleId";
      setGuildSetting(ctx.db, guildId, key, role.id);
      log.info("Ayar güncellendi", { guildId, key, by: interaction.user.id });

      const embed =
        sub === "yetkili-rol"
          ? ui.success("Yetkili rolü ayarlandı", `${roleMention(role.id)} rolündekiler kayıt ve takım başvurularını onaylayıp reddedebilir.`)
          : ui.success("Kayıtlı oyuncu rolü ayarlandı", `Kaydı onaylanan oyunculara ${roleMention(role.id)} verilecek.`);
      withWarnings(embed, sub === "kayitli-rol" ? roleWarnings(role) : []);
      await interaction.reply({ embeds: [embed] });
      await audit(ctx, interaction.guild, {
        action: "Ayar değiştirildi",
        actorId: interaction.user.id,
        lines: [`**${sub === "yetkili-rol" ? "Yetkili rolü" : "Kayıtlı oyuncu rolü"}:** ${roleMention(role.id)}`],
      });
      return;
    }
  },
};
