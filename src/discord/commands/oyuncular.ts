// /oyuncular — veritabanına kayıtlı tüm oyuncular (isim, oyun ID, mevki, takım, Discord) CSV dosyası olarak. Yalnızca yetkililer
// (yetkili rolü / Sunucuyu Yönet / ana yönetici); cevap kişiye özel. Kullanıcı isteği 2026-10-09.

import { AttachmentBuilder, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder, userMention } from "discord.js";
import { getGuildSettings } from "../../db/settings.ts";
import { listRegisteredPlayers, playersCsv } from "../../kayit/export.ts";
import { log } from "../../logger.ts";
import { isMainAdmin, isStaff } from "../permissions.ts";
import type { SlashCommand } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

/** Kartta önizlenen satır sayısı (tamamı dosyada). */
const PREVIEW = 25;

export const oyuncular: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("oyuncular")
    .setDescription("Veritabanına kayıtlı tüm oyuncuları ID'leriyle dosya olarak verir (yetkili)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .toJSON(),

  async execute(interaction, ctx) {
    if (!isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId)) && !isMainAdmin(interaction.member, ctx.db)) {
      return void (await interaction.reply({ ...msg.error("Bu komutu yalnızca yetkililer kullanabilir.", "Yetki yok"), ...EPHEMERAL }));
    }
    await interaction.deferReply(EPHEMERAL);
    const rows = listRegisteredPlayers(ctx.db, interaction.guildId);
    log.info("Oyuncu listesi alındı", { by: interaction.user.id, count: rows.length });
    if (rows.length === 0) return void (await interaction.editReply(msg.info("Veritabanında kayıtlı oyuncu yok")));
    const lines = rows.slice(0, PREVIEW).map((r, i) => `${i + 1}. **${r.gameName}** ${r.gameId} · ${userMention(r.discordUserId)}${r.teamName ? ` · ${r.teamName}` : ""}`);
    const embed = ui
      .info(`🪪 Kayıtlı oyuncular (${rows.length})`, [lines.join("\n").slice(0, 3800), ...(rows.length > PREVIEW ? ["", `-# İlk ${PREVIEW} gösteriliyor; tamamı ekteki dosyada.`] : [])].join("\n"))
      .setFooter({ text: "TYL Lig Botu · dosya Excel / Google Sheets ile açılır" });
    const file = new AttachmentBuilder(Buffer.from(playersCsv(rows), "utf8"), { name: "kayitli-oyuncular.csv" });
    await interaction.editReply({ embeds: [embed], files: [file] });
  },
};
