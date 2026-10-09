// /duyuru-dm onay butonu (prefix "dmd"): duyuruyu seçilen kişilere DM ile iletir. Yalnızca ana yönetici.
// İlerleme log kanalındaki bir mesajda güncellenir (kişiye özel cevap Discord'da yalnızca 15 dk düzenlenebiliyor; 500 kişi
// saatler sürebiliyor) ve kişiye özel cevapta da ilk 14 dk; bitince o mesaj özete döner. Log kanalı yoksa özet audit ile düşer.

import type { Guild, Message } from "discord.js";
import { listRegisteredPlayers } from "../../kayit/export.ts";
import { DM_MAX_FAIL_STREAK, DUYURU_DM_ACTIVE, progressText, runningGuilds, sendSequential, type DmTarget } from "../../duyuru/dm.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { log } from "../../logger.ts";
import { audit } from "../audit.ts";
import { isMainAdmin } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

/** Hedef kişiler (Discord ID). "herkes": REST üye listesi (Discord panelinde Server Members Intent açık olmalı). */
export async function collectTargets(guild: Guild, ctx: AppContext, target: DmTarget): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  if (target === "kayitli") return { ok: true, ids: listRegisteredPlayers(ctx.db, guild.id).map((p) => p.discordUserId) };
  const ids: string[] = [];
  let after: string | undefined;
  try {
    for (;;) {
      const page = await guild.members.list({ limit: 1000, ...(after ? { after } : {}) });
      for (const m of page.values()) if (!m.user.bot) ids.push(m.id);
      if (page.size < 1000) break;
      after = page.lastKey();
    }
  } catch (err) {
    log.warn("Üye listesi alınamadı (Server Members Intent kapalı olabilir)", { err });
    return { ok: false, error: "Sunucu üye listesi alınamadı. Discord Developer Portal → Bot → **Server Members Intent** açık olmalı." };
  }
  return { ok: true, ids };
}

/** Kişiye özel cevabın güvenle düzenlenebildiği süre (Discord sınırı 15 dk). */
const EPHEMERAL_EDIT_MS = 14 * 60 * 1000;

/** Log kanalına ilerleme mesajı atar; kanal yoksa / yazılamıyorsa null. */
async function openLogMessage(guild: Guild, ctx: AppContext, embed: ReturnType<typeof ui.info>): Promise<Message | null> {
  const { logChannelId } = getGuildSettings(ctx.db, guild.id);
  if (!logChannelId) return null;
  try {
    const ch = await guild.channels.fetch(logChannelId);
    if (!ch || !ch.isTextBased() || !ch.isSendable()) return null;
    return await ch.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    log.warn("Duyuru DM ilerleme mesajı log kanalına atılamadı", { err });
    return null;
  }
}

export const duyuruDmHandler: ComponentHandler = {
  prefix: "dmd",
  async execute(interaction, ctx) {
    const [, action, channelId, messageId, target] = interaction.customId.split(":");
    if (action !== "gonder" || !interaction.isButton() || !channelId || !messageId || (target !== "kayitli" && target !== "herkes")) {
      return void (await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL }));
    }
    if (!isMainAdmin(interaction.member, ctx.db)) return void (await interaction.reply({ ...msg.error("Bunu yalnızca ana yönetici yapabilir.", "Yetki yok"), ...EPHEMERAL }));
    if (!DUYURU_DM_ACTIVE) return void (await interaction.update({ embeds: [ui.info("Toplu DM kapalı", "Duyuru DM gönderimi kapatıldı; gönderim başlatılmadı.")], components: [] }));
    if (runningGuilds.has(interaction.guildId)) return void (await interaction.reply({ ...msg.info("Gönderim zaten sürüyor"), ...EPHEMERAL }));
    runningGuilds.add(interaction.guildId);
    try {
      await interaction.update({ embeds: [ui.info("📨 Gönderim başladı", "Kişiler toplanıyor…")], components: [] });
      const ch = await interaction.guild.channels.fetch(channelId).catch(() => null);
      const message = ch?.isTextBased() ? await ch.messages.fetch(messageId).catch(() => null) : null;
      if (!message) return void (await interaction.editReply(msg.error("Mesaj artık bulunamıyor.", "Gönderilemedi")));
      const targets = await collectTargets(interaction.guild, ctx, target);
      if (!targets.ok) return void (await interaction.editReply(msg.error(targets.error, "Gönderilemedi")));
      log.info("Duyuru DM gönderimi başladı", { by: interaction.user.id, target, count: targets.ids.length, messageId });
      const startedAt = Date.now();
      const total = targets.ids.length;
      const targetText = target === "kayitli" ? "kayıtlı oyuncular" : "sunucudaki herkes";
      const progressEmbed = (text: string) =>
        ui.info("📨 Duyuru DM gönderiliyor", `${message.url}\nHedef: ${targetText} · Başlatan: <@${interaction.user.id}>\n${text}`);
      const logMessage = await openLogMessage(interaction.guild, ctx, progressEmbed(progressText(0, total, { sent: 0, failed: 0 }, 0)));
      await interaction
        .editReply({ embeds: [ui.info("📨 Gönderiliyor", `0/${total}${logMessage ? `\nİlerleme log kanalında da güncellenir: ${logMessage.url}` : ""}`)] })
        .catch(() => null);
      let lastEdit = 0;
      const r = await sendSequential(
        targets.ids,
        async (id) => {
          const user = await ctx.client.users.fetch(id).catch(() => null);
          if (!user || user.bot) return "failed";
          // DM açma ve iletme hataları fırlatılır: sendSequential kodu okuyup Discord uyarısında durur.
          const dm = await user.createDM();
          await message.forward(dm);
          return "sent";
        },
        {
          onProgress: (done, s) => {
            if (Date.now() - lastEdit < 15_000) return; // ara güncelleme 15 sn'de bir
            lastEdit = Date.now();
            const text = progressText(done, total, s, Date.now() - startedAt);
            // Kişiye özel cevap 15 dk sonra düzenlenemez (Discord); sonrası yalnızca log kanalındaki mesaj.
            if (Date.now() - startedAt < EPHEMERAL_EDIT_MS) {
              void interaction.editReply({ embeds: [ui.info("📨 Gönderiliyor", `${text}${logMessage ? `\nİlerleme: ${logMessage.url}` : ""}`)] }).catch(() => null);
            }
            if (logMessage) void logMessage.edit({ embeds: [progressEmbed(text)] }).catch(() => null);
          },
        },
      );
      log.info("Duyuru DM gönderimi bitti", { by: interaction.user.id, target, ...r });
      const counts = `✅ **${r.sent}** kişiye gitti · ❌ **${r.failed}** kişiye gitmedi (DM kapalı ya da sunucudan çıkmış).`;
      const why =
        r.stopped === "discord"
          ? "Discord botu fazla hızlı DM attığı için uyardı."
          : `Arka arkaya **${DM_MAX_FAIL_STREAK}** kişiye gitmedi (çoğunun DM'i kapalı).`;
      const embed = r.stopped
        ? ui.warning("Gönderim durduruldu", `${counts}\n**${r.remaining}** kişiye hiç denenmedi. ${why} Spam işareti almamak için bot kendiliğinden durdu; tekrar denemeden önce birkaç saat bekle, mümkünse **kayıtlı oyuncular** hedefini kullan.`)
        : ui.success("Gönderim bitti", counts);
      await interaction.editReply({ embeds: [embed] }).catch(() => null);
      const finalLines = [message.url, `Hedef: ${targetText} · Başlatan: <@${interaction.user.id}>`];
      if (logMessage && (await logMessage.edit({ embeds: [embed.setDescription(`${finalLines.join("\n")}\n${embed.data.description ?? ""}`)] }).then(() => true, () => false))) return;
      await audit(ctx, interaction.guild, {
        action: r.stopped ? "Duyuru DM gönderimi durduruldu" : "Duyuru DM ile iletildi",
        actorId: interaction.user.id,
        kind: r.stopped ? "warning" : "info",
        lines: [message.url, `Hedef: ${targetText}`, `Gitti: ${r.sent} · Gitmedi: ${r.failed}${r.stopped ? ` · Denenmedi: ${r.remaining} (${why})` : ""}`],
      });
    } finally {
      runningGuilds.delete(interaction.guildId);
    }
  },
};
