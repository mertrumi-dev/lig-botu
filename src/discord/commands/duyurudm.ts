// /duyuru-dm mesaj:<mesaj linki> hedef:<kayıtlı|herkes> — kanaldaki bir duyuruyu DM ile iletir. Yalnızca ana yönetici.
// Önce kişiye özel önizleme (kaç kişiye, ne kadar sürer) + "Evet, gönder"; gönderim components/duyurudm.ts'de. 2026-10-09.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { DM_MAX_FAIL_STREAK, estimateMinutes, parseMessageLink, runningGuilds, type DmTarget } from "../../duyuru/dm.ts";
import { collectTargets } from "../components/duyurudm.ts";
import { isMainAdmin } from "../permissions.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

export const duyuruDm: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("duyuru-dm")
    .setDescription("Kanaldaki bir duyuruyu oyunculara DM ile iletir (ana yönetici)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((o) => o.setName("mesaj").setDescription("Duyuru mesajının linki (mesaja sağ tık → Mesaj Linkini Kopyala)").setRequired(true))
    .addStringOption((o) =>
      o
        .setName("hedef")
        .setDescription("Kime gitsin")
        .setRequired(true)
        .addChoices({ name: "Veritabanındaki kayıtlı oyuncular", value: "kayitli" }, { name: "Sunucudaki herkes (spam riski)", value: "herkes" }),
    )
    .toJSON(),

  async execute(interaction, ctx) {
    if (!isMainAdmin(interaction.member, ctx.db)) return void (await interaction.reply({ ...msg.error("Bu komutu yalnızca ana yönetici kullanabilir.", "Yetki yok"), ...EPHEMERAL }));
    const link = parseMessageLink(interaction.options.getString("mesaj", true), interaction.guildId);
    if (!link) return void (await interaction.reply({ ...msg.error("Mesaj linki anlaşılmadı. Duyuruya sağ tıkla → **Mesaj Linkini Kopyala** ve onu yapıştır.", "Gönderilemedi"), ...EPHEMERAL }));
    const target = interaction.options.getString("hedef", true) as DmTarget;
    if (runningGuilds.has(interaction.guildId)) return void (await interaction.reply({ ...msg.error("Şu an başka bir DM gönderimi sürüyor; bitince tekrar dene.", "Bekle"), ...EPHEMERAL }));
    await interaction.deferReply(EPHEMERAL);

    const ch = await interaction.guild.channels.fetch(link.channelId).catch(() => null);
    const message = ch?.isTextBased() ? await ch.messages.fetch(link.messageId).catch(() => null) : null;
    if (!message) return void (await interaction.editReply(msg.error("Mesaj bulunamadı ya da bot o kanalı göremiyor.", "Gönderilemedi")));
    const targets = await collectTargets(interaction.guild, ctx, target);
    if (!targets.ok) return void (await interaction.editReply(msg.error(targets.error, "Gönderilemedi")));
    if (targets.ids.length === 0) return void (await interaction.editReply(msg.info("Gönderilecek kimse yok")));

    const embed = ui.warning(
      "Duyuru DM ile gönderilsin mi?",
      [
        `**Mesaj:** ${message.url}`,
        `**Kime:** ${target === "kayitli" ? "veritabanındaki kayıtlı oyuncular" : "sunucudaki herkes (botlar hariç)"} · **${targets.ids.length} kişi**`,
        `**Süre:** yaklaşık ${estimateMinutes(targets.ids.length)} dk (Discord spam saymasın diye yavaş gönderilir)`,
        `🛑 Discord uyarırsa ya da arka arkaya ${DM_MAX_FAIL_STREAK} kişiye gitmezse gönderim kendiliğinden durur.`,
        ...(target === "herkes" ? ["", "⚠️ Discord, bir botun herkese toplu DM atmasını spam sayıp botu kısıtlayabilir."] : []),
        "",
        "Gönderilen DM'ler **geri alınamaz**.",
      ].join("\n"),
    );
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`dmd:gonder:${link.channelId}:${link.messageId}:${target}`).setLabel("Evet, gönder").setEmoji("📨").setStyle(ButtonStyle.Danger),
    );
    await interaction.editReply({ embeds: [embed], components: [row] });
  },
};
