// /ayar — botun sunucu ayarları. Yalnızca "Sunucuyu Yönet" izni olanlar görür.
//   /ayar yetkili-kanal kanal:#...   kayıt başvurularının düşeceği kanal
//   /ayar yetkili-rol rol:@...        onay/red yapabilecek rol (yöneticiler her zaman yapabilir)
//   /ayar kayitli-rol rol:@...        onaylanan oyuncuya verilecek rol
//   /ayar goster                      mevcut ayarlar

import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  roleMention,
  type Role,
} from "discord.js";
import { getGuildSettings, setGuildSetting } from "../../db/settings.ts";
import { log } from "../../logger.ts";
import type { SlashCommand } from "../types.ts";

const STAFF_CHANNEL_NEEDS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
];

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

export const ayar: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("ayar")
    .setDescription("Bot ayarları")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName("yetkili-kanal")
        .setDescription("Kayıt başvurularının düşeceği yetkili kanalını ayarlar")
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
    .addSubcommand((sub) => sub.setName("goster").setDescription("Mevcut ayarları gösterir"))
    .toJSON(),

  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);

    if (sub === "goster") {
      const s = getGuildSettings(ctx.db, guildId);
      const lines = [
        `Yetkili kanalı: ${s.staffChannelId ? channelMention(s.staffChannelId) : "ayarlanmadı"}`,
        `Yetkili rolü: ${s.staffRoleId ? roleMention(s.staffRoleId) : "ayarlanmadı (yalnızca yöneticiler)"}`,
        `Kayıtlı oyuncu rolü: ${s.registeredRoleId ? roleMention(s.registeredRoleId) : "ayarlanmadı"}`,
      ];
      await interaction.reply({ content: lines.join("\n"), flags: MessageFlags.Ephemeral });
      return;
    }

    if (sub === "yetkili-kanal") {
      const channel = interaction.options.getChannel("kanal", true, [ChannelType.GuildText]);
      const me = interaction.guild.members.me;
      const missing = me ? STAFF_CHANNEL_NEEDS.filter((p) => !channel.permissionsFor(me).has(p)) : [];
      setGuildSetting(ctx.db, guildId, "staffChannelId", channel.id);
      log.info("Ayar güncellendi", { guildId, key: "staffChannelId", by: interaction.user.id });
      const warning =
        missing.length > 0
          ? "\n⚠️ Botun bu kanalda görme/yazma/dosya ekleme izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa başvurular buraya düşmez."
          : "";
      await interaction.reply({
        content: `Yetkili kanalı ${channelMention(channel.id)} olarak ayarlandı.${warning}`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === "yetkili-rol" || sub === "kayitli-rol") {
      const role = interaction.options.getRole("rol", true);
      const key = sub === "yetkili-rol" ? "staffRoleId" : "registeredRoleId";
      setGuildSetting(ctx.db, guildId, key, role.id);
      log.info("Ayar güncellendi", { guildId, key, by: interaction.user.id });
      const warnings = sub === "kayitli-rol" ? roleWarnings(role) : [];
      const label = sub === "yetkili-rol" ? "Yetkili rolü" : "Kayıtlı oyuncu rolü";
      await interaction.reply({
        content: [`${label} ${roleMention(role.id)} olarak ayarlandı.`, ...warnings.map((w) => `⚠️ ${w}`)].join("\n"),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  },
};
