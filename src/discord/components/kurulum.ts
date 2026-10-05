// Kurulum önizlemesindeki Onayla / Vazgeç butonları. Onayda plan baştan hesaplanır (önizlemeden sonra sunucu değişmiş olabilir),
// butonlar hemen kalkar (çift tıklama), aynı sunucuda aynı anda tek kurulum çalışır.

import { audit } from "../audit.ts";
import { applyPlan, canRunSetup, computePlan, missingBotPermissions } from "../../kurulum/apply.ts";
import { hasWork } from "../../kurulum/plan.ts";
import { KURULUM_IDS, buildResult, ligNameFromCustomId } from "../../kurulum/view.ts";
import { log } from "../../logger.ts";
import type { ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui } from "../ui.ts";

const running = new Set<string>();

export const kurulumHandler: ComponentHandler = {
  prefix: "kurulum",
  async execute(interaction, ctx) {
    if (!interaction.isButton()) return;
    if (interaction.customId === KURULUM_IDS.cancel) {
      await interaction.update({ embeds: [ui.info("Kurulum yapılmadı", "Hiçbir şey değiştirilmedi. İstediğin zaman `/kurulum` ile yeniden başlatabilirsin.")], components: [] });
      return;
    }
    if (!canRunSetup(interaction.member)) {
      await interaction.reply({ ...msg.error("Kurulumu yalnızca sunucu sahibi ya da **Yönetici** izni olan biri yapabilir.", "Yetki yok"), ...EPHEMERAL });
      return;
    }
    const guild = interaction.guild;
    if (running.has(guild.id)) {
      await interaction.update({ embeds: [ui.warning("Kurulum zaten sürüyor", "Bitince sonucu göreceksin.")], components: [] });
      return;
    }
    running.add(guild.id);
    try {
      await interaction.update({ embeds: [ui.info("⏳ Kurulum sürüyor", "Kanallar açılıyor, paneller atılıyor. Bu birkaç dakika sürebilir.")], components: [] });
      const missing = missingBotPermissions(guild.members.me ?? (await guild.members.fetchMe().catch(() => null)));
      if (missing.length > 0) {
        await interaction.editReply(msg.error(`Botun sunucuda şu izinleri yok: **${missing.join(", ")}**.`, "Kurulum yapılamıyor"));
        return;
      }
      const plan = await computePlan(ctx, guild, ligNameFromCustomId(interaction.customId));
      if (!hasWork(plan)) {
        await interaction.editReply({ embeds: [ui.success("Kurulum tamam", "Yapılacak bir şey kalmamış; her şey zaten ayarlı.")], components: [] });
        return;
      }
      const result = await applyPlan(ctx, guild, plan, interaction.user.tag);
      await interaction.editReply(buildResult(result));
      await audit(ctx, guild, {
        action: "Sunucu kurulumu",
        actorId: interaction.user.id,
        kind: result.warnings.length > 0 ? "warning" : "success",
        lines: [
          `**Rol:** ${result.adoptedRoles} bağlandı`,
          `**Kanal:** ${result.createdCategories} kategori, ${result.createdChannels} kanal açıldı, ${result.adoptedChannels} bağlandı`,
          `**İzin:** ${result.permChannels} kanal`,
          `**Panel:** ${result.panels}`,
          ...(result.teamIcons > 0 ? [`**Takım rolü logosu:** ${result.teamIcons}`] : []),
          ...result.warnings.slice(0, 10).map((w) => `⚠️ ${w}`),
        ],
      });
    } catch (err) {
      log.error("Sunucu kurulumu yarıda kaldı", { err, guildId: guild.id });
      await interaction.editReply(msg.error("Kurulum yarıda kaldı. `/kurulum`'u tekrar çalıştır; yapılanlar korunur, yalnızca eksikler tamamlanır.", "Kurulum tamamlanamadı")).catch(() => null);
    } finally {
      running.delete(guild.id);
    }
  },
};
