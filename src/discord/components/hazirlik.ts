// Hazırlık Maçı buton ve form işleyicileri (prefix "hz"; 2026-10-08). Kayıt şartı yok: hazırlık kanalını gören herkes rakip
// arayabilir. Aramayı yalnızca açan kişi (ya da yetkili) durdurur; şifreyi ve "Maç Bitti"yi yalnızca iki taraf ya da yetkili kullanır.
// Bütün cevaplar kişiye özel. Akış: src/hazirlik/flow.ts; veritabanı: src/db/hazirlik.ts.

import { roleMention, type ButtonInteraction, type ModalSubmitInteraction } from "discord.js";
import { HzError, findMatch, findSearch, isMatchSide } from "../../db/hazirlik.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { beginSearch, finishMatch, refreshHzPanel, stopSearch } from "../../hazirlik/flow.ts";
import { HZ_FIELDS, HZ_IDS, buildSearchModal, hzRoomName } from "../../hazirlik/view.ts";
import { log } from "../../logger.ts";
import { audit } from "../audit.ts";
import { isMainAdmin, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { HZ_IDS };

export const hazirlikHandler: ComponentHandler = {
  prefix: "hz",
  async execute(interaction, ctx) {
    const [, action, a1] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    if (action === "ara" && interaction.isButton()) return handleSearchButton(interaction, ctx);
    if (action === "araform" && interaction.isModalSubmit()) return handleSearchForm(interaction, ctx);
    if (action === "rol" && interaction.isButton()) return handleRole(interaction, ctx);
    if (action === "kur" && interaction.isButton()) return handleSetup(interaction, ctx);
    if (action === "durdur" && interaction.isButton() && Number.isInteger(n1)) return handleStop(interaction, ctx, n1);
    if (action === "sifre" && interaction.isButton() && Number.isInteger(n1)) return handlePassword(interaction, ctx, n1);
    if (action === "bitti" && interaction.isButton() && Number.isInteger(n1)) return handleFinish(interaction, ctx, n1);
    log.warn("Geçersiz hz customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

async function handleSearchButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!getGuildSettings(ctx.db, interaction.guildId).scrimChannelId)
    return void (await interaction.reply({ ...msg.error("Hazırlık maçı kanalı henüz ayarlanmadı; bir yetkiliye haber ver.", "Rakip aranamadı"), ...EPHEMERAL }));
  await interaction.showModal(buildSearchModal());
}

async function handleSearchForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const team = interaction.fields.getTextInputValue(HZ_FIELDS.team);
  let outcome;
  try {
    outcome = await beginSearch(ctx, interaction.guild, interaction.user.id, team);
  } catch (err) {
    if (err instanceof HzError) return void (await interaction.editReply(msg.error(err.message, "Rakip aranamadı")));
    throw err;
  }
  const r = outcome.result;
  const embed =
    r.kind === "matched"
      ? ui.success("Rakip bulundu!", `**${r.match.guest.teamName}** 🆚 **${r.match.host.teamName}**. Oda **${hzRoomName(r.match.id)}**, şifre DM'den geldi; alt başlığa bak.`)
      : ui.success("Rakip aranıyor", `**${r.search.teamName}** için arama açıldı. Başka bir takım arayınca eşleşirsiniz; etiket ve DM gelecek.`);
  await interaction.editReply({ embeds: [withWarnings(embed, outcome.warnings)] });
}

async function handleRole(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const roleId = getGuildSettings(ctx.db, interaction.guildId).scrimRoleId;
  if (!roleId) return void (await interaction.editReply(msg.error("TYL HZ rolü henüz ayarlanmadı; bir yetkiliye haber ver.", "Rol verilemedi")));
  const has = interaction.member.roles.cache.has(roleId);
  try {
    if (has) await interaction.member.roles.remove(roleId, "Hazırlık maçı bildirimi bırakıldı");
    else await interaction.member.roles.add(roleId, "Hazırlık maçı bildirimi alındı");
  } catch (err) {
    log.warn("TYL HZ rolü değiştirilemedi", { err, userId: interaction.user.id });
    return void (await interaction.editReply(msg.error("Rol değiştirilemedi; botun rolü TYL HZ rolünün üstünde olmalı.", "Rol verilemedi")));
  }
  await interaction.editReply(
    has
      ? msg.success("Bildirim kapandı", `${roleMention(roleId)} rolü alındı; artık rakip aramalarında etiketlenmeyeceksin.`)
      : msg.success("Bildirim açıldı", `${roleMention(roleId)} rolü verildi; biri rakip aradığında etiketleneceksin.`),
  );
}

/** Yetkili paneli → Hazırlık Panelini Kur (ana yönetici): paneli atar/yeniler, eksik ayarları uyarır. */
async function handleSetup(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) return void (await interaction.reply({ ...msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok"), ...EPHEMERAL }));
  await interaction.deferReply(EPHEMERAL);
  const s = getGuildSettings(ctx.db, interaction.guildId);
  const warnings: string[] = [];
  const w = await refreshHzPanel(ctx, interaction.guild);
  if (w) warnings.push(w);
  if (!s.scrimRoleId) warnings.push("TYL HZ rolü ayarlı değil (/ayar hazirlik-rol); aramalarda kimse etiketlenmez.");
  if (!s.scrimChatChannelId) warnings.push("Sohbet kanalı ayarlı değil (Kanal Ayarla → Hazırlık Maçı); eşleşme sohbete yazılmaz.");
  const done = w === null;
  await interaction.editReply({ embeds: [withWarnings(done ? ui.success("Hazırlık paneli kuruldu", `Rakip Ara paneli <#${s.scrimChannelId}> kanalına atıldı/yenilendi.`) : ui.warning("Hazırlık paneli kurulamadı"), warnings)] });
  await audit(ctx, interaction.guild, { action: "Hazırlık paneli kuruldu", actorId: interaction.user.id, lines: warnings.map((x) => `⚠️ ${x}`) });
}

async function handleStop(interaction: ButtonInteraction<"cached">, ctx: AppContext, searchId: number): Promise<void> {
  const s = findSearch(ctx.db, searchId);
  if (!s || s.status !== "searching") return void (await interaction.reply({ ...msg.info("Bu arama zaten kapanmış"), ...EPHEMERAL }));
  if (s.userId !== interaction.user.id && !isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId)))
    return void (await interaction.reply({ ...msg.error("Aramayı yalnızca açan kişi durdurabilir.", "Yetki yok"), ...EPHEMERAL }));
  await interaction.deferReply(EPHEMERAL);
  const stopped = await stopSearch(ctx, interaction.guild, searchId);
  await interaction.editReply(stopped ? msg.success("Arama durduruldu", `**${stopped.teamName}** için arama kapandı.`) : msg.info("Bu arama zaten kapanmış"));
}

async function requireSide(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number) {
  const m = findMatch(ctx.db, matchId);
  if (!m) {
    await interaction.reply({ ...msg.error("Maç bulunamadı."), ...EPHEMERAL });
    return null;
  }
  if (!isMatchSide(m, interaction.user.id) && !isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId))) {
    await interaction.reply({ ...msg.error("Bu buton yalnızca eşleşen iki kişi içindir.", "Yetki yok"), ...EPHEMERAL });
    return null;
  }
  return m;
}

async function handlePassword(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const m = await requireSide(interaction, ctx, matchId);
  if (!m) return;
  if (m.status !== "open") return void (await interaction.reply({ ...msg.info("Bu maç kapandı"), ...EPHEMERAL }));
  await interaction.reply({ ...msg.info("🔑 Oda bilgisi", `Oda adı: **${hzRoomName(m.id)}**\nŞifre: **${m.password}**\n-# Şifreyi sohbete yazma; yalnızca rakibinle paylaş.`), ...EPHEMERAL });
}

async function handleFinish(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const m = await requireSide(interaction, ctx, matchId);
  if (!m) return;
  await interaction.deferReply(EPHEMERAL);
  const done = await finishMatch(ctx, interaction.guild, matchId, interaction.user.id);
  await interaction.editReply(done ? msg.success("Maç kapandı", "Konu birazdan silinecek. İyi oyunlar!") : msg.info("Bu maç zaten kapanmış"));
}
