// /panel — butonlu panel mesajlarını kanala atar. Yalnızca "Sunucuyu Yönet" izni olanlar görür.
//   /panel kayit   bulunulan kanala oyuncu kaydı bilgi paneli (İsim/ID Değişikliği İste butonu)
//   /panel takim   bulunulan kanala "Takım Başvurusu Yap" / "Başvurumu Düzenle" butonları
//   /panel yetkili bulunulan kanala (yetkili kanalı önerilir) yetkili paneli
// Onay cevabı yalnızca komutu yazana görünür: panel oyuncu kanalına gidiyor, oraya ikinci bir mesaj düşmesin.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  channelMention,
} from "discord.js";
import { getCurrentSeason } from "../../db/seasons.ts";
import { listOpenLeagues } from "../../db/leagues.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { KIMLIK_IDS } from "../components/kimlik.ts";
import { log } from "../../logger.ts";
import { TAKIM_IDS } from "../../takim/staffMessage.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../../takim/validation.ts";
import { buildYetkiliPanel } from "../../yetkili/panel.ts";
import { buildMatchPanel } from "../../mac/view.ts";
import { audit } from "../audit.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

/** "Takım Başvurusu Yap" / "Başvurumu Düzenle" paneli (/panel takim ve /kurulum). */
export function buildTakimPanel(seasonNumber: number | null) {
  const embed = ui
    .info(seasonNumber !== null ? `🏆 Sezon ${seasonNumber} — Takım Başvurusu` : "🏆 Takım Başvurusu")
    .setDescription(
      [
        "**Takım Başvurusu Yap** butonuna bas; takım adını, logonu ve kadronu tek formda gir.",
        "",
        `👥 **Kadro:** C1 kaptan + C2 kaptan + ${TEAM_SIZE_MIN - 2}-${TEAM_SIZE_MAX - 2} oyuncu (toplam ${TEAM_SIZE_MIN}-${TEAM_SIZE_MAX} kişi)`,
        "🪪 Formdan sonra yalnızca veritabanında olmayan oyuncuların isim ve ID'sini girersin; kayıtlıların ID'si sorulmaz (değiştiyse başvurudan sonra **ID Değiştir**)",
        "👤 Bir oyuncu yalnızca **bir** takımda olabilir",
        "✏️ Başvuruyu C1 veya C2 kaptan gönderir; kapanışa kadar **Başvurumu Düzenle** ile değiştirebilir",
        "🔒 Başvurular kapandığında hepsi yetkili onayına gider",
      ].join("\n"),
    );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TAKIM_IDS.apply).setLabel("Takım Başvurusu Yap").setEmoji("🏆").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(TAKIM_IDS.edit).setLabel("Başvurumu Düzenle").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

/** Kayıt kanalı paneli (/panel kayit ve /kurulum). Ayrı kayıt adımı kalktı (2026-10-07); yalnızca bilgi + İsim/ID değişikliği. */
export function buildKayitPanel() {
  const embed = ui
    .info("🪪 Oyuncu Kaydı")
    .setDescription(
      [
        "Lige ayrıca kayıt olman **gerekmiyor**.",
        "",
        "Takım başvurusunda ya da transferde kaptan oyun içi ismini ve `#` ile başlayan oyun ID'ni girer; ELO/Ranked oynamak istersen kayıt penceresi kendiliğinden açılır.",
        "Kaydın kalıcıdır: sonraki sezonlarda aynı kayıtla devam eder, profilinde geçmiş sezonların istatistikleri görünür.",
        "",
        "⚠️ İsim/ID sezonda yalnızca **1 kez**, yetkili onayıyla değiştirilebilir (**İsim/ID Değişikliği İste**).",
      ].join("\n"),
    );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KIMLIK_IDS.request).setLabel("İsim/ID Değişikliği İste").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

export const panel: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Butonlu panel mesajları")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) => sub.setName("kayit").setDescription("Bu kanala oyuncu kaydı bilgi panelini atar"))
    .addSubcommand((sub) => sub.setName("takim").setDescription("Bu kanala 'Takım Başvurusu Yap' panelini atar"))
    .addSubcommand((sub) => sub.setName("yetkili").setDescription("Bu kanala yetkili panelini atar"))
    .addSubcommand((sub) => sub.setName("mac").setDescription("Bu kanala 'Maç Sonucu Bildir' panelini atar"))
    .toJSON(),

  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand(true);

    const channel = interaction.channel;
    if (!channel || !channel.isSendable()) {
      await interaction.reply({ ...msg.error("Bu kanala mesaj gönderemiyorum."), ...EPHEMERAL });
      return;
    }

    if (sub === "mac") {
      await channel.send(buildMatchPanel());
      log.info("Maç sonucu paneli gönderildi", { channelId: channel.id, by: interaction.user.id });

      const confirm = ui.success("Maç sonucu paneli gönderildi");
      // Maç kanalları lige özel: bitmemiş liglerden kanalı eksik olanlar uyarılır.
      const incomplete = listOpenLeagues(ctx.db, interaction.guildId).filter((l) => !l.resultReviewChannelId || !l.resultsChannelId).map((l) => l.name);
      withWarnings(confirm, incomplete.length > 0 ? [`Şu liglerde maç sonuç onay / sonuç kanalı ayarlı değil (lig kartı → Kanallar): ${incomplete.join(", ")}`] : []);
      await interaction.reply({ embeds: [confirm], ...EPHEMERAL });
      await audit(ctx, interaction.guild, {
        action: "Panel gönderildi",
        actorId: interaction.user.id,
        lines: [`**Maç sonucu paneli** → ${channelMention(channel.id)}`],
      });
      return;
    }

    if (sub === "yetkili") {
      await channel.send(buildYetkiliPanel());
      log.info("Yetkili paneli gönderildi", { channelId: channel.id, by: interaction.user.id });

      const settings = getGuildSettings(ctx.db, interaction.guildId);
      const confirm = ui.success("Yetkili paneli gönderildi");
      withWarnings(confirm, settings.logChannelId ? [] : ["Log kanalı ayarlı değil; yetkili işlemleri yalnızca dosya loguna yazılır. Paneldeki **Kanal Ayarla** ile seçin."]);
      await interaction.reply({ embeds: [confirm], ...EPHEMERAL });
      await audit(ctx, interaction.guild, {
        action: "Panel gönderildi",
        actorId: interaction.user.id,
        lines: [`**Yetkili paneli** → ${channelMention(channel.id)}`],
      });
      return;
    }

    if (sub === "takim") {
      const season = getCurrentSeason(ctx.db, interaction.guildId);
      await channel.send(buildTakimPanel(season?.number ?? null));
      log.info("Takım paneli gönderildi", { channelId: channel.id, by: interaction.user.id });

      const confirm = ui.success("Takım paneli gönderildi");
      withWarnings(confirm, season?.applicationsOpen ? [] : ["Başvurular şu an kapalı; `/basvuru ac sezon:<numara>` yapılana kadar buton çalışmaz."]);
      await interaction.reply({ embeds: [confirm], ...EPHEMERAL });
      await audit(ctx, interaction.guild, {
        action: "Panel gönderildi",
        actorId: interaction.user.id,
        lines: [`**Takım paneli** → ${channelMention(channel.id)}`],
      });
      return;
    }

    await channel.send(buildKayitPanel());
    log.info("Kayıt paneli gönderildi", { channelId: channel.id, by: interaction.user.id });

    const settings = getGuildSettings(ctx.db, interaction.guildId);
    const confirm = ui.success("Kayıt paneli gönderildi");
    withWarnings(confirm, settings.staffChannelId ? [] : ["Yetkili kanalı henüz ayarlanmadı; yetkili panelindeki **Kanal Ayarla** ile seçilene kadar kayıt butonu çalışmaz."]);
    await interaction.reply({ embeds: [confirm], ...EPHEMERAL });
    await audit(ctx, interaction.guild, {
      action: "Panel gönderildi",
      actorId: interaction.user.id,
      lines: [`**Kayıt paneli** → ${channelMention(channel.id)}`],
    });
  },
};
