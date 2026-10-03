// Demo lig kontrol paneli (/demo, yalnızca ana yönetici, kişiye özel). Adımlar: Hazırla (rol seç) → başvuruları kapat ve onayla →
// ligi kur ve başlat → hız + profil kanalı → Oynat → (Duraklat) → Temizle.
// customId'ler: demo:rol | demo:hiz | demo:profil | demo:oynat | demo:durdur | demo:temizle | demo:temizleonay

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type MessageActionRowComponentBuilder,
} from "discord.js";
import { maxRound } from "../../db/matches.ts";
import { cleanupDemo } from "../../demo/cleanup.ts";
import { applyMentionPolicy, demoLeague, releaseLeague, startDemoLoop, stopDemoLoop } from "../../demo/engine.ts";
import { DemoError, prepareDemo } from "../../demo/prepare.ts";
import { PACES, demoPlayers, demoTeamIds, getDemo, setDemoPace, setDemoProfileChannel, setDemoStatus, type DemoRun } from "../../demo/state.ts";
import { log } from "../../logger.ts";
import { isMainAdmin } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, UI_COLORS, msg, ui, withWarnings } from "../ui.ts";

export const DEMO_IDS = {
  role: "demo:rol",
  pace: "demo:hiz",
  profile: "demo:profil",
  play: "demo:oynat",
  pause: "demo:durdur",
  clean: "demo:temizle",
  cleanConfirm: "demo:temizleonay",
} as const;

const STATUS_LABEL: Record<DemoRun["status"], string> = { prepared: "🟡 Hazır", running: "▶️ Oynuyor", paused: "⏸️ Duraklatıldı", finished: "🏁 Bitti" };

export function buildDemoPanel(ctx: AppContext, guildId: string): { embeds: EmbedBuilder[]; components: ActionRowBuilder<MessageActionRowComponentBuilder>[] } {
  const demo = getDemo(ctx.db, guildId);
  const league = demo ? demoLeague(ctx, guildId) : null;
  const status = !demo
    ? "⚪ Hazırlanmadı"
    : `${STATUS_LABEL[demo.status]} · ${demoPlayers(ctx.db, guildId).length} oyuncu, ${demoTeamIds(ctx.db, guildId).length} takım` +
      (league ? ` · **${league.name}** ${league.lastPostedRound}/${maxRound(ctx.db, league.id)}. hafta` : " · lig henüz başlamadı");
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🎬 Demo Lig")
    .setDescription(
      [
        `**Durum:** ${status}`,
        "",
        "1. `/basvuru ac` ile başvuruları aç, aşağıdan oyuncuların alınacağı **rolü seç** → oyuncular kayıtlı sayılır, 8 takım başvurusu gelir.",
        "2. `/basvuru kapat` → yetkili kanalına düşen 8 başvuruyu **Onayla** (takım rolleri oluşur).",
        "3. **Lig Ayarla** → 8 takımla lig kur, kanallarını ver, **başlat**.",
        "4. Hızı ve (isteğe bağlı) profil kanalını seç → **▶️ Oynat**. Kaptanlar saat ayarlar, erteler, sonuç bildirir; yetkili onaylar; haftalar sezon sonuna ve şampiyonluğa kadar akar. Arada ELO ve Ranked (2v2, 3v3, 4v4 Hazırlık) maçları oynanır.",
        "5. İş bitince **🧹 Temizle**: demo rolleri, takımları, ligi ve kayıtları geri alınır; demo boyunca botun kanallara attığı mesajlar ve açtığı konular silinir.",
        "",
        "-# Demo sürerken bot kimseyi etiketlemez ve demo oyuncularına DM atmaz.",
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu · Demo" });

  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  if (!demo) {
    rows.push(
      new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
        new RoleSelectMenuBuilder().setCustomId(DEMO_IDS.role).setPlaceholder("Oyuncuların alınacağı rol (ör. player) → Hazırla").setMinValues(1).setMaxValues(1),
      ),
    );
    return { embeds: [embed], components: rows };
  }
  rows.push(
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(DEMO_IDS.pace)
        .addOptions(PACES.map((p) => new StringSelectMenuOptionBuilder().setValue(String(p.sec)).setLabel(`Hız: ${p.label}`).setDescription(p.hint).setDefault(p.sec === demo.paceSec))),
    ),
  );
  const channel = new ChannelSelectMenuBuilder().setCustomId(DEMO_IDS.profile).setChannelTypes(ChannelType.GuildText).setPlaceholder("Profillerin atılacağı kanal (isteğe bağlı)").setMinValues(0).setMaxValues(1);
  if (demo.profileChannelId) channel.setDefaultChannels(demo.profileChannelId);
  rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(channel));
  rows.push(
    new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder().setCustomId(DEMO_IDS.play).setLabel("Oynat").setEmoji("▶️").setStyle(ButtonStyle.Success).setDisabled(demo.status === "running" || demo.status === "finished"),
      new ButtonBuilder().setCustomId(DEMO_IDS.pause).setLabel("Duraklat").setEmoji("⏸️").setStyle(ButtonStyle.Secondary).setDisabled(demo.status !== "running"),
      new ButtonBuilder().setCustomId(DEMO_IDS.clean).setLabel("Temizle").setEmoji("🧹").setStyle(ButtonStyle.Danger).setDisabled(demo.status === "running"),
    ),
  );
  return { embeds: [embed], components: rows };
}

export const demoHandler: ComponentHandler = {
  prefix: "demo",
  async execute(interaction, ctx) {
    if (!isMainAdmin(interaction.member, ctx.db)) {
      return void (await interaction.reply({ ...msg.error("Demo'yu yalnızca ana yönetici yönetebilir.", "Yetki yok"), ...EPHEMERAL }));
    }
    const guild = interaction.guild;
    const id = interaction.customId;

    if (id === DEMO_IDS.role && interaction.isRoleSelectMenu()) {
      const roleId = interaction.values[0]!;
      await interaction.deferUpdate();
      await interaction.editReply({ embeds: [ui.info("⏳ Demo hazırlanıyor", "Rol üyeleri toplanıyor, kayıtlar ve takım başvuruları oluşturuluyor… (1-2 dk)")], components: [] });
      try {
        const r = await prepareDemo(ctx, guild, roleId, interaction.user.id);
        applyMentionPolicy(ctx, guild.id);
        await interaction.editReply(buildDemoPanel(ctx, guild.id));
        await interaction.followUp({
          embeds: [withWarnings(ui.success("Demo hazır", `**${r.players}** oyuncu kayıtlı sayıldı; **${r.teams.length}** takım başvurusu geldi:\n${r.teams.map((t) => `• ${t}`).join("\n")}\n\nSıradaki adım: \`/basvuru kapat\` → yetkili kanalında başvuruları **Onayla**.`), r.warnings)],
          ...EPHEMERAL,
        });
      } catch (err) {
        if (!(err instanceof DemoError)) log.error("Demo hazırlanamadı", { err });
        await interaction.editReply(buildDemoPanel(ctx, guild.id));
        await interaction.followUp({ ...msg.error(err instanceof DemoError ? err.message : "Demo hazırlanırken hata oluştu (bot.log).", "Demo hazırlanamadı"), ...EPHEMERAL });
      }
      return;
    }

    const demo = getDemo(ctx.db, guild.id);
    if (!demo) return void (await interaction.reply({ ...msg.error("Önce demoyu hazırla (/demo → rol seç)."), ...EPHEMERAL }));

    if (id === DEMO_IDS.pace && interaction.isStringSelectMenu()) {
      const sec = Number.parseInt(interaction.values[0] ?? "", 10);
      if (PACES.some((p) => p.sec === sec)) setDemoPace(ctx.db, guild.id, sec);
      if (demo.status === "running") startDemoLoop(ctx, sec);
      return void (await interaction.update(buildDemoPanel(ctx, guild.id)));
    }
    if (id === DEMO_IDS.profile && interaction.isChannelSelectMenu()) {
      setDemoProfileChannel(ctx.db, guild.id, interaction.values[0] ?? null);
      return void (await interaction.update(buildDemoPanel(ctx, guild.id)));
    }
    if (id === DEMO_IDS.play && interaction.isButton()) {
      const league = demoLeague(ctx, guild.id);
      if (!league || league.status !== "active") {
        return void (await interaction.reply({ ...msg.error("Demo takımlarıyla başlatılmış bir lig yok. Başvuruları onayla, **Lig Ayarla** ile ligi kur ve başlat.", "Oynatılamıyor"), ...EPHEMERAL }));
      }
      setDemoStatus(ctx.db, guild.id, "running");
      applyMentionPolicy(ctx, guild.id);
      startDemoLoop(ctx, getDemo(ctx.db, guild.id)!.paceSec);
      log.info("Demo oynatıldı", { by: interaction.user.id, leagueId: league.id });
      return void (await interaction.update(buildDemoPanel(ctx, guild.id)));
    }
    if (id === DEMO_IDS.pause && interaction.isButton()) {
      stopDemoLoop();
      setDemoStatus(ctx.db, guild.id, "paused");
      releaseLeague(ctx, guild.id);
      return void (await interaction.update(buildDemoPanel(ctx, guild.id)));
    }
    if (id === DEMO_IDS.clean && interaction.isButton()) {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(DEMO_IDS.cleanConfirm).setLabel("Evet, demoyu sil").setEmoji("🧹").setStyle(ButtonStyle.Danger),
      );
      return void (await interaction.reply({
        ...msg.warning("Demo silinsin mi?", "Takım rolleri ve emojileri silinir, demo oyuncularından kayıtlı ve kaptan rolü alınır; demo ligi, takımları, kayıtları ve ELO/Ranked verisi veritabanından silinir. Demo boyunca botun kanallara attığı mesajlar ve açtığı konular da silinir (kural kartı, ELO/Ranked panelleri ve liderlik tabloları kalır). Geri alınamaz."),
        components: [row],
        ...EPHEMERAL,
      }));
    }
    if (id === DEMO_IDS.cleanConfirm && interaction.isButton()) {
      await interaction.deferUpdate();
      await interaction.editReply({ embeds: [ui.info("⏳ Demo temizleniyor")], components: [] });
      try {
        const r = await cleanupDemo(ctx, guild);
        await interaction.editReply({ embeds: [withWarnings(ui.success("Demo temizlendi", `${r.players} oyuncu kaydı, ${r.teams} takım, ${r.leagues} lig ve ${r.messagesDeleted} mesaj/konu silindi; roller geri alındı. Etiketler yeniden açık.`), r.warnings)], components: [] });
      } catch (err) {
        log.error("Demo temizlenemedi", { err });
        await interaction.editReply({ ...msg.error("Temizlik sırasında hata oluştu; veritabanı değişmedi (bot.log).", "Temizlenemedi"), components: [] });
      }
      return;
    }
    log.warn("Geçersiz demo customId", { customId: id, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};
