// Yetkili paneli → Kayıt Sil (yetki `oyuncu-duzenle`, kullanıcı isteği 2026-10-09). Üye seçilir → engel yoksa kırmızı
// "Evet, kaydı sil" onayı → kayıt kapanır (src/kayit/remove.ts), kayıtlı rolü alınır, ID kanalındaki kartı silinir, log kanalına kayıt.
// customId'ler: kayitsil:ac | kayitsil:form | kayitsil:onay:<oyuncu>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  ModalBuilder,
  UserSelectMenuBuilder,
  userMention,
  type ButtonInteraction,
  type Guild,
  type ModalSubmitInteraction,
} from "discord.js";
import { findActiveByUser, findById, type Player } from "../../db/players.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { removalProblems, removeRegistration } from "../../kayit/remove.ts";
import { log } from "../../logger.ts";
import { refreshApplyPanel } from "../../turnuva/flow.ts";
import { audit } from "../audit.ts";
import { hasPermission } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export const KAYITSIL_IDS = {
  open: "kayitsil:ac",
  form: "kayitsil:form",
  confirm: (playerId: number) => `kayitsil:onay:${playerId}`,
} as const;
const FIELD = "oyuncu";
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const FAILED = "Kayıt silinemedi";

export const kayitSilHandler: ComponentHandler = {
  prefix: "kayitsil",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    if (!hasPermission(interaction.member, ctx.db, "oyuncu-duzenle")) {
      log.warn("Yetkisiz kayıt silme denemesi", { userId: interaction.user.id });
      return void (await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL }));
    }
    if (action === "ac" && interaction.isButton()) return void (await interaction.showModal(buildModal()));
    if (action === "form" && interaction.isModalSubmit()) return handleForm(interaction, ctx);
    const playerId = arg ? Number.parseInt(arg, 10) : Number.NaN;
    if (action === "onay" && interaction.isButton() && Number.isInteger(playerId)) return handleConfirm(interaction, ctx, playerId);
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

function buildModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(KAYITSIL_IDS.form)
    .setTitle("Kayıt Sil")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyuncu")
        .setDescription("Kaydı silinecek Discord üyesi. Sonraki adımda onay istenir.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(FIELD).setMinValues(1).setMaxValues(1)),
    );
}

async function handleForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  const userId = interaction.fields.getSelectedUsers(FIELD)?.first()?.id;
  const player = userId ? findActiveByUser(ctx.db, interaction.guildId, userId) : null;
  if (!player) return void (await interaction.reply({ ...msg.error("Bu üyenin veritabanında kaydı yok.", FAILED), ...EPHEMERAL }));
  const problems = removalProblems(ctx.db, player);
  if (problems.length > 0) {
    return void (await interaction.reply({ ...msg.error(problems.map((p) => `• ${p}`).join("\n"), FAILED), ...EPHEMERAL }));
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KAYITSIL_IDS.confirm(player.id)).setLabel("Evet, kaydı sil").setEmoji("🗑️").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({
    embeds: [
      ui.warning(
        "Kayıt silinsin mi",
        `${userMention(player.discordUserId)} · **${player.gameName}** ${player.gameId}\n\n` +
          "• Veritabanından çıkar; kayıtlı rolü alınır, ID kanalındaki kartı silinir.\n" +
          "• Eski maçları ve istatistikleri silinmez (geçmiş bozulmasın).\n" +
          "• Başvurusu açık 1v1 turnuvası varsa oradan da çıkar.\n" +
          "• Geri alınamaz; kişi istersen sonra takım başvurusu / transfer / turnuva başvurusuyla yeniden kaydolabilir.",
      ),
    ],
    components: [row],
    ...EPHEMERAL,
  });
}

async function handleConfirm(interaction: ButtonInteraction<"cached">, ctx: AppContext, playerId: number): Promise<void> {
  await interaction.deferUpdate();
  const player = findById(ctx.db, playerId);
  const fail = (text: string) => interaction.editReply({ ...msg.error(text, FAILED), components: [] });
  if (!player || player.guildId !== interaction.guildId || (player.status !== "approved" && player.status !== "pending")) {
    return void (await fail("Kayıt bulunamadı ya da zaten silinmiş."));
  }
  // Onay ekranı açıkken oyuncu takıma girmiş olabilir: yeniden kontrol.
  const problems = removalProblems(ctx.db, player);
  if (problems.length > 0) return void (await fail(problems.map((p) => `• ${p}`).join("\n")));
  const { removed, tournamentIds } = removeRegistration(ctx.db, player.id, interaction.user.id);
  if (!removed) return void (await fail("Kayıt az önce silinmiş."));
  log.info("Kayıt silindi", { playerId: player.id, by: interaction.user.id, tournaments: tournamentIds });

  const warnings = await cleanupDiscord(interaction.guild, ctx, player);
  for (const id of tournamentIds) {
    const w = await refreshApplyPanel(ctx, interaction.guild, id).catch(() => "Turnuva başvuru paneli güncellenemedi.");
    if (w) warnings.push(w);
  }
  await interaction.editReply({
    embeds: [withWarnings(ui.success("Kayıt silindi", `${userMention(player.discordUserId)} · **${player.gameName}** ${player.gameId}`), warnings)],
    components: [],
  });
  await audit(ctx, interaction.guild, {
    action: "Kayıt silindi",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [
      `**Oyuncu:** ${userMention(player.discordUserId)} · ${player.gameName} ${player.gameId} (#${player.id})`,
      ...(tournamentIds.length > 0 ? [`Açık turnuva başvurusundan çıkarıldı (${tournamentIds.length}).`] : []),
      ...warnings.map((w) => `⚠️ ${w}`),
    ],
  });
}

/** Kayıtlı rolünü alır, ID kartını siler. Uyarı listesi döner (işlem yine tamam sayılır). */
async function cleanupDiscord(guild: Guild, ctx: AppContext, player: Player): Promise<string[]> {
  const settings = getGuildSettings(ctx.db, guild.id);
  const warnings: string[] = [];
  if (settings.registeredRoleId) {
    const member = await guild.members.fetch(player.discordUserId).catch(() => null);
    if (member?.roles.cache.has(settings.registeredRoleId)) {
      await member.roles.remove(settings.registeredRoleId, `Kayıt silindi #${player.id}`).catch((err: unknown) => {
        log.warn("Kayıtlı rolü alınamadı", { err, playerId: player.id });
        warnings.push("Kayıtlı rolü alınamadı (botun rolü daha aşağıda olabilir).");
      });
    }
  }
  if (settings.idChannelId && player.idLogMessageId) {
    const channel = await guild.channels.fetch(settings.idChannelId).catch(() => null);
    const card = channel?.isTextBased() ? await channel.messages.fetch(player.idLogMessageId).catch(() => null) : null;
    if (card) await card.delete().catch(() => warnings.push("ID kanalındaki kart silinemedi."));
  }
  return warnings;
}
