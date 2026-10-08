// /ayar — botun rol ve yönetici ayarları. Yalnızca "Sunucuyu Yönet" izni olanlar görür; cevaplar kanalda herkese açıktır.
//   /ayar yetkili-rol rol:@...        onay/red yapabilecek rol (yöneticiler her zaman yapabilir)
//   /ayar kayitli-rol rol:@...        onaylanan oyuncuya verilecek rol
//   /ayar kaptan-rol rol:@...         takım onayında C1/C2 kaptanlara verilecek rol
//   /ayar ana-yonetici ekle|cikar kullanici:@...   bot yetkisi dağıtabilen kişiler (yalnızca sunucu sahibi kullanır)
//   /ayar goster                      mevcut ayarlar (kanallar dahil)
// Kanallar (yetkili, log, ID) yetkili panelindeki "Kanal Ayarla" formundan seçilir. Her ayar değişikliği log kanalına düşer.

import {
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
import { canManageMainAdmins } from "../permissions.ts";
import type { SlashCommand } from "../types.ts";
import { msg, ui, withWarnings } from "../ui.ts";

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
    { name: "TYL HZ (hazırlık) rolü", value: s.scrimRoleId ? roleMention(s.scrimRoleId) : "— ayarlanmadı", inline: true },
    { name: "ID kanalı", value: s.idChannelId ? channelMention(s.idChannelId) : "— ayarlanmadı", inline: true },
    {
      name: "Sonuç emojileri",
      value: `gol ${s.goalEmoji ?? "⚽ (varsayılan)"} · asist ${s.assistEmoji ?? "🅰️ (varsayılan)"} · CS ${s.csEmoji ?? "🧤 (varsayılan)"}`,
      inline: false,
    },
    {
      name: "Ana yöneticiler",
      value: [`${userMention(ownerId)} (sunucu sahibi)`, ...mainAdminIds.map(userMention)].join("\n").slice(0, 1024),
      inline: false,
    },
  ];
}

/** Sunucu emojisi "<:ad:id>" / "<a:ad:id>" ya da kısa bir unicode emoji; aksi halde null. */
export function parseEmoji(raw: string): string | null {
  const t = raw.trim();
  const custom = t.match(/^<(a?):([A-Za-z0-9_]{2,32}):(\d{17,20})>$/);
  if (custom) return `<${custom[1]}:${custom[2]}:${custom[3]}>`;
  if (t.length === 0 || t.length > 8 || /\s/.test(t) || /^[A-Za-z0-9:<>]+$/.test(t)) return null;
  return t;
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
        .setName("hazirlik-rol")
        .setDescription("Hazırlık maçı aranınca etiketlenecek rolü (TYL HZ) seçer")
        .addRoleOption((opt) => opt.setName("rol").setDescription("TYL HZ rolü").setRequired(true)),
    )
    .addSubcommandGroup((group) =>
      group
        .setName("ana-yonetici")
        .setDescription("Bot yetkisi dağıtabilen ana yöneticiler (sunucu sahibi / ana yönetici; ilkini Yönetici atar)")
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
    .addSubcommand((sub) =>
      sub
        .setName("emoji")
        .setDescription("Maç sonucu mesajlarındaki gol / asist / CS emojilerini ayarlar")
        .addStringOption((opt) => opt.setName("gol").setDescription("Gol emojisi (sunucu emojisini yapıştır)").setRequired(true))
        .addStringOption((opt) => opt.setName("asist").setDescription("Asist emojisi").setRequired(true))
        .addStringOption((opt) => opt.setName("cs").setDescription("Clean sheet emojisi").setRequired(true)),
    )
    .addSubcommand((sub) => sub.setName("goster").setDescription("Mevcut ayarları gösterir"))
    .toJSON(),

  async execute(interaction, ctx) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand(true);

    if (interaction.options.getSubcommandGroup() === "ana-yonetici") {
      const ownerId = interaction.guild.ownerId;
      // Sunucu sahibi ve mevcut ana yöneticiler; hiç ana yönetici yoksa Yönetici izni olan biri ilkini atayabilir.
      if (!canManageMainAdmins(interaction.member, ctx.db)) {
        await interaction.reply(
          msg.error(
            "Ana yöneticileri sunucu sahibi ya da mevcut bir ana yönetici ekleyip çıkarabilir. Sunucuda henüz ana yönetici yoksa **Yönetici** izni olan biri ilkini atayabilir.",
            "Yetki yok",
          ),
        );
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

    if (sub === "emoji") {
      const values = { goalEmoji: interaction.options.getString("gol", true), assistEmoji: interaction.options.getString("asist", true), csEmoji: interaction.options.getString("cs", true) } as const;
      for (const [key, raw] of Object.entries(values)) {
        const parsed = parseEmoji(raw);
        if (!parsed) {
          await interaction.reply(msg.error(`"${raw}" bir emoji değil. Sunucu emojisini (:ad:) ya da tek bir emoji yapıştır.`, "Emoji ayarlanamadı"));
          return;
        }
        setGuildSetting(ctx.db, guildId, key as "goalEmoji" | "assistEmoji" | "csEmoji", parsed);
      }
      log.info("Ayar güncellendi", { guildId, key: "resultEmojis", by: interaction.user.id });
      await interaction.reply(msg.success("Sonuç emojileri ayarlandı", `Gol ${parseEmoji(values.goalEmoji)} · Asist ${parseEmoji(values.assistEmoji)} · CS ${parseEmoji(values.csEmoji)}`));
      return;
    }

    if (sub === "goster") {
      const embed = ui
        .info("⚙️ Bot Ayarları")
        .addFields(settingsFields(getGuildSettings(ctx.db, guildId), interaction.guild.ownerId, mainAdminIds(ctx.db, guildId)));
      await interaction.reply({ embeds: [embed] });
      return;
    }

    if (sub === "yetkili-rol" || sub === "kayitli-rol" || sub === "kaptan-rol" || sub === "hazirlik-rol") {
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
        "hazirlik-rol": {
          key: "scrimRoleId",
          label: "TYL HZ rolü",
          text: `Biri hazırlık maçı rakibi aradığında ${roleMention(role.id)} etiketlenecek; oyuncular paneldeki 🔔 butonuyla rolü alıp bırakabilir.`,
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
