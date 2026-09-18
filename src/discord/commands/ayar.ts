// /ayar — botun sunucu ayarları. Yalnızca "Sunucuyu Yönet" izni olanlar görür; cevaplar kanalda herkese açıktır.
//   /ayar yetkili-kanal kanal:#...   kayıt ve takım başvurularının düşeceği kanal
//   /ayar yetkili-rol rol:@...        onay/red yapabilecek rol (yöneticiler her zaman yapabilir)
//   /ayar kayitli-rol rol:@...        onaylanan oyuncuya verilecek rol
//   /ayar kaptan-rol rol:@...         takım onayında C1/C2 kaptanlara verilecek rol
//   /ayar log-kanal kanal:#...        yetkili işlemlerinin (denetim kaydı) düşeceği kanal
//   /ayar id-kanal kanal:#...         onaylanan oyuncuların profil resmi + isim + ID kartlarının düşeceği kanal
//   /ayar ana-yonetici ekle|cikar kullanici:@...   bot yetkisi dağıtabilen kişiler (yalnızca sunucu sahibi kullanır)
//   /ayar goster                      mevcut ayarlar
// Her ayar değişikliği log kanalına da düşer.

import {
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
  roleMention,
  userMention,
  type Role,
} from "discord.js";
import type { Database } from "../../db/index.ts";
import { getGuildSettings, setGuildSetting, type GuildSettings } from "../../db/settings.ts";
import { grant, listGrants, revoke } from "../../db/staff.ts";
import { log } from "../../logger.ts";
import { MAIN_ADMIN } from "../../yetkili/permissions.ts";
import { audit } from "../audit.ts";
import type { SlashCommand } from "../types.ts";
import { msg, ui, withWarnings } from "../ui.ts";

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

function settingsFields(s: GuildSettings, ownerId: string, mainAdminIds: readonly string[]) {
  return [
    { name: "Yetkili kanalı", value: s.staffChannelId ? channelMention(s.staffChannelId) : "— ayarlanmadı", inline: true },
    { name: "Yetkili rolü", value: s.staffRoleId ? roleMention(s.staffRoleId) : "— yalnızca yöneticiler", inline: true },
    { name: "Kayıtlı oyuncu rolü", value: s.registeredRoleId ? roleMention(s.registeredRoleId) : "— ayarlanmadı", inline: true },
    { name: "Log kanalı", value: s.logChannelId ? channelMention(s.logChannelId) : "— ayarlanmadı", inline: true },
    { name: "Kaptan rolü", value: s.captainRoleId ? roleMention(s.captainRoleId) : "— ayarlanmadı", inline: true },
    { name: "ID kanalı", value: s.idChannelId ? channelMention(s.idChannelId) : "— ayarlanmadı", inline: true },
    {
      name: "Ana yöneticiler",
      value: [`${userMention(ownerId)} (sunucu sahibi)`, ...mainAdminIds.map(userMention)].join("\n").slice(0, 1024),
      inline: false,
    },
  ];
}

/** Sunucu sahibi dışındaki ana yöneticiler. */
function mainAdminIds(db: Database, guildId: string): string[] {
  return listGrants(db, guildId)
    .filter((g) => g.permission === MAIN_ADMIN)
    .map((g) => g.discordUserId);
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
        .setName("kaptan-rol")
        .setDescription("Takım onayında C1/C2 kaptanlara verilecek rolü ayarlar")
        .addRoleOption((opt) => opt.setName("rol").setDescription("Kaptan rolü").setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName("log-kanal")
        .setDescription("Yetkili işlemlerinin kaydının düşeceği log kanalını ayarlar")
        .addChannelOption((opt) =>
          opt.setName("kanal").setDescription("Log kanalı").addChannelTypes(ChannelType.GuildText).setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName("id-kanal")
        .setDescription("Onaylanan oyuncuların profil resmi + isim + ID kartlarının düşeceği kanalı ayarlar")
        .addChannelOption((opt) =>
          opt.setName("kanal").setDescription("ID kanalı").addChannelTypes(ChannelType.GuildText).setRequired(true),
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName("ana-yonetici")
        .setDescription("Bot yetkisi dağıtabilen ana yöneticiler (yalnızca sunucu sahibi)")
        .addSubcommand((sub) =>
          sub
            .setName("ekle")
            .setDescription("Kişiyi ana yönetici yapar")
            .addUserOption((opt) => opt.setName("kullanici").setDescription("Ana yönetici olacak kişi").setRequired(true)),
        )
        .addSubcommand((sub) =>
          sub
            .setName("cikar")
            .setDescription("Kişinin ana yöneticiliğini kaldırır")
            .addUserOption((opt) => opt.setName("kullanici").setDescription("Ana yöneticilikten çıkarılacak kişi").setRequired(true)),
        ),
    )
    .addSubcommand((sub) => sub.setName("goster").setDescription("Mevcut ayarları gösterir"))
    .toJSON(),

  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);

    if (interaction.options.getSubcommandGroup() === "ana-yonetici") {
      const ownerId = interaction.guild.ownerId;
      if (interaction.user.id !== ownerId) {
        await interaction.reply(msg.error("Ana yöneticileri yalnızca sunucu sahibi ekleyip çıkarabilir.", "Yetki yok"));
        return;
      }
      const target = interaction.options.getUser("kullanici", true);
      if (target.bot) return void (await interaction.reply(msg.error("Botlara yetki verilmez.")));
      if (target.id === ownerId) {
        await interaction.reply(msg.info("Sunucu sahibi zaten ana yönetici", "Sahip her zaman ana yöneticidir; eklenip çıkarılamaz."));
        return;
      }

      if (sub === "ekle") {
        if (!grant(ctx.db, guildId, target.id, MAIN_ADMIN, interaction.user.id)) {
          await interaction.reply(msg.info("Zaten ana yönetici", `${userMention(target.id)} zaten ana yönetici.`));
          return;
        }
        log.info("Ana yönetici eklendi", { guildId, userId: target.id, by: interaction.user.id });
        await interaction.reply(
          msg.success("Ana yönetici eklendi", `${userMention(target.id)} artık bot yetkisi dağıtabilir ve tüm yetkilere sahip.`),
        );
      } else {
        if (!revoke(ctx.db, guildId, target.id, MAIN_ADMIN)) {
          await interaction.reply(msg.info("Ana yönetici değil", `${userMention(target.id)} zaten ana yönetici değil.`));
          return;
        }
        log.info("Ana yönetici çıkarıldı", { guildId, userId: target.id, by: interaction.user.id });
        await interaction.reply(
          msg.success("Ana yönetici çıkarıldı", `${userMention(target.id)} artık ana yönetici değil. Kişiye ayrıca verilmiş yetkiler varsa duruyor.`),
        );
      }
      await audit(ctx, interaction.guild, {
        action: sub === "ekle" ? "Ana yönetici eklendi" : "Ana yönetici çıkarıldı",
        actorId: interaction.user.id,
        lines: [`**Kişi:** ${userMention(target.id)}`],
      });
      return;
    }

    if (sub === "goster") {
      const embed = ui
        .info("⚙️ Bot Ayarları")
        .addFields(settingsFields(getGuildSettings(ctx.db, guildId), interaction.guild.ownerId, mainAdminIds(ctx.db, guildId)));
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (sub === "yetkili-kanal" || sub === "log-kanal" || sub === "id-kanal") {
      const channel = interaction.options.getChannel("kanal", true, [ChannelType.GuildText]);
      const CHANNEL_SETTINGS = {
        "yetkili-kanal": {
          key: "staffChannelId",
          label: "Yetkili kanalı",
          text: `Kayıt ve takım başvuruları ${channelMention(channel.id)} kanalına düşecek.`,
          needs: STAFF_CHANNEL_NEEDS,
          missingText: "Botun bu kanalda görme/yazma/dosya ekleme izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa başvurular buraya düşmez.",
        },
        "log-kanal": {
          key: "logChannelId",
          label: "Log kanalı",
          text: `Yetkili işlemlerinin kaydı ${channelMention(channel.id)} kanalına düşecek.`,
          needs: LOG_CHANNEL_NEEDS,
          missingText: "Botun bu kanalda görme/yazma izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa kayıtlar buraya düşmez.",
        },
        "id-kanal": {
          key: "idChannelId",
          label: "ID kanalı",
          text: `Onaylanan oyuncuların profil resmi, ismi ve ID'si ${channelMention(channel.id)} kanalına düşecek.`,
          needs: STAFF_CHANNEL_NEEDS,
          missingText: "Botun bu kanalda görme/yazma/dosya ekleme izni eksik görünüyor. Kanal izinlerini kontrol edin; yoksa kartlar buraya düşmez.",
        },
      } as const;
      const { key, label, text, needs, missingText } = CHANNEL_SETTINGS[sub];
      const me = interaction.guild.members.me;
      const missing = me ? needs.filter((p) => !channel.permissionsFor(me).has(p)) : [];
      setGuildSetting(ctx.db, guildId, key, channel.id);
      log.info("Ayar güncellendi", { guildId, key, by: interaction.user.id });

      const embed = ui.success(`${label} ayarlandı`, text);
      withWarnings(embed, missing.length > 0 ? [missingText] : []);
      await interaction.reply({ embeds: [embed] });
      await audit(ctx, interaction.guild, {
        action: "Ayar değiştirildi",
        actorId: interaction.user.id,
        lines: [`**${label}:** ${channelMention(channel.id)}`],
      });
      return;
    }

    if (sub === "yetkili-rol" || sub === "kayitli-rol" || sub === "kaptan-rol") {
      const role = interaction.options.getRole("rol", true);
      const ROLE_SETTINGS = {
        "yetkili-rol": {
          key: "staffRoleId",
          label: "Yetkili rolü",
          text: `${roleMention(role.id)} rolündekiler kayıt ve takım başvurularını onaylayıp reddedebilir.`,
          botAssigns: false,
        },
        "kayitli-rol": {
          key: "registeredRoleId",
          label: "Kayıtlı oyuncu rolü",
          text: `Kaydı onaylanan oyunculara ${roleMention(role.id)} verilecek.`,
          botAssigns: true,
        },
        "kaptan-rol": {
          key: "captainRoleId",
          label: "Kaptan rolü",
          text: `Takım onaylandığında C1 ve C2 kaptanlara ${roleMention(role.id)} verilecek.`,
          botAssigns: true,
        },
      } as const;
      const { key, label, text, botAssigns } = ROLE_SETTINGS[sub];
      setGuildSetting(ctx.db, guildId, key, role.id);
      log.info("Ayar güncellendi", { guildId, key, by: interaction.user.id });

      const embed = ui.success(`${label} ayarlandı`, text);
      withWarnings(embed, botAssigns ? roleWarnings(role) : []);
      await interaction.reply({ embeds: [embed] });
      await audit(ctx, interaction.guild, {
        action: "Ayar değiştirildi",
        actorId: interaction.user.id,
        lines: [`**${label}:** ${roleMention(role.id)}`],
      });
      return;
    }
  },
};
