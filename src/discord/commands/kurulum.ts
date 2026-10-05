// /kurulum — sunucunun rol ve kanallarını botun kendisi kurar (kullanıcı isteği 2026-10-04): eksik roller ve emojili kanallar açılır,
// botun kanal ayarları doldurulur, paneller / afişler / sabit görseller atılır. Önce önizleme + Onayla butonu; hiçbir şey silinmez,
// tekrar çalıştırılabilir. Yalnızca sunucu sahibi ya da Yönetici izni olan biri.
//   /kurulum              sunucu geneli + bitmemiş ligler ve kupalar
//   /kurulum lig:1. Lig   ayrıca henüz oluşturulmamış ligin kategorisi ve kanalları (lig formunda seçilir)

import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder, type Guild, type GuildMember } from "discord.js";
import { listOpenLeagues } from "../../db/leagues.ts";
import { canRunSetup, computePlan, missingBotPermissions } from "../../kurulum/apply.ts";
import { normalizeName } from "../../kurulum/plan.ts";
import { buildPreview } from "../../kurulum/view.ts";
import type { AppContext, SlashCommand } from "../types.ts";
import { EPHEMERAL, msg } from "../ui.ts";

export const LIG_NAME_MAX = 40;

/** Önizleme (komut ve "yeniden hesapla" için ortak). İzin eksikse hata kartı. */
export async function previewFor(ctx: AppContext, guild: Guild, member: GuildMember, ligName: string | null) {
  if (!canRunSetup(member)) return msg.error("Kurulumu yalnızca sunucu sahibi ya da **Yönetici** izni olan biri yapabilir.", "Yetki yok");
  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  const missing = missingBotPermissions(me);
  if (missing.length > 0) return msg.error(`Botun sunucuda şu izinleri yok: **${missing.join(", ")}**. Sunucu Ayarları → Roller'den botun rolüne verip tekrar dene.`, "Kurulum yapılamıyor");
  const plan = await computePlan(ctx, guild, ligName);
  const leagues = listOpenLeagues(ctx.db, guild.id);
  const pendingLeague = ligName && !leagues.some((l) => normalizeName(l.name) === normalizeName(ligName)) ? ligName : null;
  return buildPreview(plan, ligName, { pendingLeague, noLeague: leagues.length === 0 && !ligName, noRegisteredRole: plan.roles.some((r) => r.key === "registeredRoleId" && r.action.type === "missing") });
}

export const kurulum: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName("kurulum")
    .setDescription("Sunucunun rol ve kanallarını kurar (önce önizleme gösterir)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts(InteractionContextType.Guild)
    .addStringOption((opt) =>
      opt.setName("lig").setDescription("Henüz oluşturulmamış ligin adı (ör. 1. Lig): kategorisi ve kanalları da açılır").setMaxLength(LIG_NAME_MAX),
    )
    .toJSON(),

  async execute(interaction, ctx) {
    await interaction.deferReply(EPHEMERAL);
    const ligName = interaction.options.getString("lig")?.trim() || null;
    await interaction.editReply(await previewFor(ctx, interaction.guild, interaction.member, ligName));
  },
};
