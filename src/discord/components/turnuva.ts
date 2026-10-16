// 1v1 turnuva buton ve form işleyicileri (prefix "tv"; kullanıcı isteği 2026-10-09).
// Yönetim (oluştur, kanallar, başvuru aç/kapa, kura, iptal) yalnızca ana yönetici; maç kararı (onay, skor yazma, hükmen) yetkili
// (yetkili rolü / Sunucuyu Yönet) ya da ana yönetici. Başvuru: veritabanında olan direkt katılır, olmayana isim + ID formu açılır
// ve oyuncu kaydı açılır (takım başvurusuyla aynı yol: insertApproved + welcomeAddedPlayer). Cevaplar kişiye özel.
// Akış: src/turnuva/flow.ts; veritabanı: src/db/turnuva.ts.

import { ChannelType, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction, userMention } from "discord.js";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, findById, insertApproved, type Player } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import {
  TurnuvaError,
  addEntry,
  cancelTournament,
  correctResult,
  correctableMatches,
  correctionTarget,
  createTournament,
  decideMatch,
  entryCount,
  findEntryByIdentity,
  findTMatch,
  findTournament,
  isBye,
  isSide,
  listTMatches,
  listTournaments,
  removeEntry,
  replaceEntry,
  reportScore,
  resetDraw,
  setRegistrationOpen,
  startTournament,
  updateTournamentSetup,
  type DecideResult,
  type TMatch,
  type Tournament,
  type TournamentChannels,
} from "../../db/turnuva.ts";
import { validateGameId, validateGameName } from "../../kayit/validation.ts";
import { welcomeAddedPlayer } from "../../kayit/welcome.ts";
import { log } from "../../logger.ts";
import { firstRoundByes, parseGoals, roundCount, scoreProblem } from "../../turnuva/bracket.ts";
import { afterCorrection, afterDecision, announceStart, cleanupReset, matchNames, openRoundThreads, playerInfo, postReport, publishRound, refreshApplyPanel, refreshBracket, roundText } from "../../turnuva/flow.ts";
import {
  TV_FIELDS,
  TV_IDS,
  buildApplyModal,
  buildCorrectionActions,
  buildCorrectionPicker,
  buildCorrectionScoreModal,
  buildCard,
  buildFixModal,
  buildForfeitPicker,
  buildManager,
  buildReportModal,
  buildSetupModal,
  buildSwapModal,
  confirmRow,
  type CardState,
} from "../../turnuva/view.ts";
import { audit } from "../audit.ts";
import { isMainAdmin, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { TV_IDS };

type Replyable = ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached"> | StringSelectMenuInteraction<"cached">;

/** Ana yönetici işlemleri (turnuva kurulumu). */
const ADMIN_ACTIONS = new Set(["panel", "yeni", "yeniform", "sec", "kart", "ayar", "ayarform", "panelat", "kapat", "ac", "kura", "kuraonay", "iptal", "iptalonay", "yenile", "sifirla", "sifirlaonay", "degis", "degisform", "gduzelt", "gmac", "gskor", "gskorform", "ghukmen"]);
const MAIN_ADMIN_ONLY = msg.error("Turnuva yönetimini yalnızca ana yönetici yapabilir.", "Yetki yok");

export const turnuvaHandler: ComponentHandler = {
  prefix: "tv",
  async execute(interaction, ctx) {
    const [, action = "", a1, a2] = interaction.customId.split(":");
    const id = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    const id2 = a2 ? Number.parseInt(a2, 10) : Number.NaN;
    if (ADMIN_ACTIONS.has(action) && !isMainAdmin(interaction.member, ctx.db)) {
      log.warn("Yetkisiz turnuva işlemi denemesi", { customId: interaction.customId, userId: interaction.user.id });
      return void (await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL }));
    }
    try {
      if (action === "panel" && interaction.isButton()) return await handleManager(interaction, ctx);
      if (action === "yeni" && interaction.isButton()) return void (await interaction.showModal(buildSetupModal(TV_IDS.createForm, null)));
      if (action === "yeniform" && interaction.isModalSubmit()) return await handleCreate(interaction, ctx);
      if (action === "sec" && interaction.isStringSelectMenu()) return await handleCard(interaction, ctx, Number.parseInt(interaction.values[0] ?? "", 10), true);
      if (!Number.isInteger(id)) return await invalid(interaction);
      if (action === "kart" && interaction.isButton()) return await handleCard(interaction, ctx, id, true);
      if (action === "ayar" && interaction.isButton()) return await handleSetupButton(interaction, ctx, id);
      if (action === "ayarform" && interaction.isModalSubmit()) return await handleSetupForm(interaction, ctx, id);
      if (action === "panelat" && interaction.isButton()) return await handlePostPanel(interaction, ctx, id);
      if (action === "kapat" && interaction.isButton()) return await handleRegistration(interaction, ctx, id, false);
      if (action === "ac" && interaction.isButton()) return await handleRegistration(interaction, ctx, id, true);
      if (action === "kura" && interaction.isButton()) return await handleDrawAsk(interaction, ctx, id);
      if (action === "kuraonay" && interaction.isButton()) return await handleDraw(interaction, ctx, id);
      if (action === "iptal" && interaction.isButton()) return await handleCancelAsk(interaction, ctx, id);
      if (action === "iptalonay" && interaction.isButton()) return await handleCancel(interaction, ctx, id);
      if (action === "yenile" && interaction.isButton()) return await handleRefresh(interaction, ctx, id);
      if (action === "sifirla" && interaction.isButton()) return await handleResetAsk(interaction, ctx, id);
      if (action === "sifirlaonay" && interaction.isButton()) return await handleReset(interaction, ctx, id);
      if (action === "degis" && interaction.isButton()) return await handleSwapButton(interaction, ctx, id);
      if (action === "degisform" && interaction.isModalSubmit()) return await handleSwapForm(interaction, ctx, id);
      if (action === "gduzelt" && interaction.isButton()) return await handleCorrectAsk(interaction, ctx, id);
      if (action === "gmac" && interaction.isStringSelectMenu()) return await handleCorrectPick(interaction, ctx, Number.parseInt(interaction.values[0] ?? "", 10));
      if (action === "gskor" && interaction.isButton()) return await handleCorrectScoreButton(interaction, ctx, id);
      if (action === "gskorform" && interaction.isModalSubmit()) return await handleCorrect(interaction, ctx, id, "score");
      if (action === "ghukmen" && interaction.isButton() && Number.isInteger(id2)) return await handleCorrect(interaction, ctx, id, id2);
      if (action === "basvur" && interaction.isButton()) return await handleApply(interaction, ctx, id);
      if (action === "basvurform" && interaction.isModalSubmit()) return await handleApplyForm(interaction, ctx, id);
      if (action === "geri" && interaction.isButton()) return await handleWithdraw(interaction, ctx, id);
      if (action === "bildir" && interaction.isButton()) return await handleReportButton(interaction, ctx, id);
      if (action === "bildirform" && interaction.isModalSubmit()) return await handleReportForm(interaction, ctx, id);
      if (action === "onay" && interaction.isButton()) return await handleConfirm(interaction, ctx, id);
      if (action === "duzelt" && interaction.isButton()) return await handleFixButton(interaction, ctx, id);
      if (action === "duzeltform" && interaction.isModalSubmit()) return await handleFixForm(interaction, ctx, id);
      if (action === "hukmen" && interaction.isButton()) return await handleForfeitButton(interaction, ctx, id);
      if (action === "hukmenver" && interaction.isButton() && Number.isInteger(id2)) return await handleForfeit(interaction, ctx, id, id2);
      return await invalid(interaction);
    } catch (err) {
      if (!(err instanceof TurnuvaError)) throw err;
      const body = msg.error(err.message, "İşlem yapılamadı");
      if (interaction.deferred || interaction.replied) await interaction.editReply(body);
      else await interaction.reply({ ...body, ...EPHEMERAL });
    }
  },
};

async function invalid(interaction: Parameters<ComponentHandler["execute"]>[0]): Promise<void> {
  log.warn("Geçersiz tv customId", { customId: interaction.customId, userId: interaction.user.id });
  await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
}

async function requireTournament(interaction: Replyable, ctx: AppContext, id: number): Promise<Tournament | null> {
  const t = findTournament(ctx.db, id);
  if (!t || t.guildId !== interaction.guildId) {
    await interaction.reply({ ...msg.error("Turnuva bulunamadı."), ...EPHEMERAL });
    return null;
  }
  return t;
}

// ---------------------------------------------------------------- Yönetim

async function handleManager(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const list = listTournaments(ctx.db, interaction.guildId);
  const counts = new Map(list.map((t) => [t.id, entryCount(ctx.db, t.id)]));
  await interaction.reply({ ...buildManager(list, counts), ...EPHEMERAL });
}

function cardState(ctx: AppContext, t: Tournament): CardState {
  const round = t.status === "running" ? listTMatches(ctx.db, t.id, t.currentRound) : [];
  return {
    entries: entryCount(ctx.db, t.id),
    roundText: t.status === "running" ? roundText(t, t.currentRound) : null,
    roundDone: round.filter((m) => m.status === "done").length,
    roundTotal: round.length,
    championName: t.championPlayerId === null ? null : playerInfo(ctx, t.championPlayerId).name,
  };
}

async function handleCard(interaction: ButtonInteraction<"cached"> | StringSelectMenuInteraction<"cached">, ctx: AppContext, id: number, update: boolean): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  const payload = buildCard(t, cardState(ctx, t));
  if (update) await interaction.update({ ...payload, content: "" });
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

function readChannels(interaction: ModalSubmitInteraction<"cached">): TournamentChannels | null {
  const pick = (key: string) => interaction.fields.getSelectedChannels(key, false, [ChannelType.GuildText])?.first()?.id ?? null;
  const applyChannelId = pick(TV_FIELDS.applyChannel);
  const fixtureChannelId = pick(TV_FIELDS.fixtureChannel);
  const matchChannelId = pick(TV_FIELDS.matchChannel);
  return applyChannelId && fixtureChannelId && matchChannelId ? { applyChannelId, fixtureChannelId, matchChannelId } : null;
}

async function handleCreate(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const channels = readChannels(interaction);
  if (!channels) return void (await interaction.editReply(msg.error("Üç kanalı da seç.", "Turnuva oluşturulamadı")));
  const t = createTournament(ctx.db, {
    guildId: interaction.guildId,
    seasonId: getCurrentSeason(ctx.db, interaction.guildId)?.id ?? null,
    name: interaction.fields.getTextInputValue(TV_FIELDS.name),
    createdBy: interaction.user.id,
    ...channels,
  });
  log.info("1v1 turnuva oluşturuldu", { tournamentId: t.id, by: interaction.user.id });
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id, true);
  await interaction.editReply({ ...buildCard(t, cardState(ctx, t)), embeds: [withWarnings(buildCard(t, cardState(ctx, t)).embeds[0]!, w ? [w] : [])] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva oluşturuldu: ${t.name}`, actorId: interaction.user.id, lines: [`Başvuru paneli: <#${channels.applyChannelId}>`, ...(w ? [`⚠️ ${w}`] : [])] });
}

async function handleSetupButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  if (t.status !== "open" && t.status !== "closed") return void (await interaction.reply({ ...msg.error("Kura çekildikten sonra ad ve kanallar değiştirilemez.", "Değiştirilemez"), ...EPHEMERAL }));
  await interaction.showModal(buildSetupModal(TV_IDS.setupForm(t.id), t));
}

async function handleSetupForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.deferReply(EPHEMERAL);
  if (t.status !== "open" && t.status !== "closed") return void (await interaction.editReply(msg.error("Kura çekildikten sonra ad ve kanallar değiştirilemez.", "Değiştirilemez")));
  const channels = readChannels(interaction);
  if (!channels) return void (await interaction.editReply(msg.error("Üç kanalı da seç.", "Kaydedilemedi")));
  updateTournamentSetup(ctx.db, t.id, interaction.fields.getTextInputValue(TV_FIELDS.name), channels);
  // başvuru kanalı değiştiyse panel yeni kanala atılır (eskisi silinir)
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id, channels.applyChannelId !== t.applyChannelId);
  const fresh = findTournament(ctx.db, t.id)!;
  await interaction.editReply({ ...buildCard(fresh, cardState(ctx, fresh)), embeds: [withWarnings(buildCard(fresh, cardState(ctx, fresh)).embeds[0]!, w ? [w] : [])] });
}

async function handlePostPanel(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.deferReply(EPHEMERAL);
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id, true);
  await interaction.editReply(w ? msg.error(w, "Panel atılamadı") : msg.success("Başvuru paneli atıldı", `<#${t.applyChannelId}> kanalına atıldı ve sabitlendi.`));
}

async function handleRegistration(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number, open: boolean): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  if (!setRegistrationOpen(ctx.db, t.id, open)) return void (await interaction.reply({ ...msg.info(open ? "Başvurular zaten açık ya da kura çekildi" : "Başvurular zaten kapalı"), ...EPHEMERAL }));
  log.info(open ? "1v1 turnuva başvuruları açıldı" : "1v1 turnuva başvuruları kapandı", { tournamentId: t.id, by: interaction.user.id });
  await interaction.deferUpdate();
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id);
  const fresh = findTournament(ctx.db, t.id)!;
  await interaction.editReply({ ...buildCard(fresh, cardState(ctx, fresh)), embeds: [withWarnings(buildCard(fresh, cardState(ctx, fresh)).embeds[0]!, w ? [w] : [])] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva başvuruları ${open ? "açıldı" : "kapandı"}: ${t.name}`, actorId: interaction.user.id, lines: [`${entryCount(ctx.db, t.id)} başvuru`] });
}

async function handleDrawAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  const n = entryCount(ctx.db, t.id);
  if (t.status !== "closed") return void (await interaction.reply({ ...msg.error("Önce başvuruları kapat.", "Kura çekilemedi"), ...EPHEMERAL }));
  if (n < 2) return void (await interaction.reply({ ...msg.error(`Kura için en az 2 başvuru gerekir (şu an ${n}).`, "Kura çekilemedi"), ...EPHEMERAL }));
  const byes = firstRoundByes(n);
  const embed = ui.warning(
    `${t.name}: kura çekilsin mi?`,
    [
      `**${n} oyuncu**, ${roundCount(n)} tur (ilk tur: **${roundText({ ...t, totalRounds: roundCount(n) }, 1)}**).`,
      byes > 0
        ? `Oyuncu sayısı tek: **${n - 1} oyuncu** oynar, **1 oyuncu** 1. turu bay geçer (kurada rastgele). Sonraki turlarda da sayı tek kalırsa yalnızca 1 kişi bay geçer.`
        : `**${n} oyuncunun hepsi** 1. turda oynar. Sonraki turlarda sayı tek kalırsa yalnızca 1 kişi bay geçer.`,
      `1. tur fikstürü ve eleme ağacı <#${t.fixtureChannelId}> kanalına atılır, her maça <#${t.matchChannelId}> kanalında alt başlık açılır.`,
      "Kuradan sonra başvuru alınmaz ve kura **geri alınamaz**.",
    ].join("\n"),
  );
  await interaction.reply({ embeds: [embed], components: [confirmRow(TV_IDS.drawConfirm(t.id), "Evet, kurayı çek", "🎲")], ...EPHEMERAL });
}

async function handleDraw(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  if (!(await requireTournament(interaction, ctx, id))) return;
  await interaction.deferUpdate();
  const t = startTournament(ctx.db, id);
  log.info("1v1 turnuva kurası çekildi", { tournamentId: t.id, rounds: t.totalRounds, by: interaction.user.id });
  const warnings = await announceStart(ctx, interaction.guild, t.id);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Kura çekildi", `**${t.name}** başladı: ${roundText(t, 1)} fikstürü <#${t.fixtureChannelId}> kanalında, maç alt başlıkları <#${t.matchChannelId}> kanalında.`), warnings)], components: [] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva kurası çekildi: ${t.name}`, actorId: interaction.user.id, lines: [`${entryCount(ctx.db, t.id)} oyuncu · ${t.totalRounds} tur`, ...warnings.map((x) => `⚠️ ${x}`)] });
}

async function handleCancelAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.reply({
    embeds: [ui.warning(`${t.name} iptal edilsin mi?`, "Başvurular silinmez ama turnuva listeden kalkar ve başvuru paneli kapanır. **Geri alınamaz.**")],
    components: [confirmRow(TV_IDS.cancelConfirm(t.id), "Evet, iptal et", "⛔")],
    ...EPHEMERAL,
  });
}

async function handleCancel(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  if (!cancelTournament(ctx.db, t.id)) return void (await interaction.update({ ...msg.error("Kura çekilmiş turnuva iptal edilemez.", "İptal edilemedi"), components: [] }));
  await interaction.deferUpdate();
  await refreshApplyPanel(ctx, interaction.guild, t.id);
  log.info("1v1 turnuva iptal edildi", { tournamentId: t.id, by: interaction.user.id });
  await interaction.editReply({ ...msg.success("Turnuva iptal edildi", `**${t.name}** listeden kalktı.`), components: [] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva iptal edildi: ${t.name}`, actorId: interaction.user.id, lines: [] });
}

async function handleResetAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  const embed = ui.warning(
    `${t.name}: kura sıfırlansın mı?`,
    [
      "1. tur maçları, maç alt başlıkları, fikstür görselleri ve eleme ağacı **silinir**; başvurular (oyuncu listesi) kalır.",
      "Turnuva **başvurular kapalı** durumuna döner. Sonra gerekirse **Oyuncu Değiştir** (sunucudan çıkmış oyuncunun yerine yenisi), ardından **Kurayı Çek ve Başlat**.",
      "Yalnızca 1. turda ve hiçbir maç kesinleşmemişken yapılabilir.",
    ].join("\n"),
  );
  await interaction.reply({ embeds: [embed], components: [confirmRow(TV_IDS.resetConfirm(t.id), "Evet, kurayı sıfırla", "♻️")], ...EPHEMERAL });
}

async function handleReset(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  if (!(await requireTournament(interaction, ctx, id))) return;
  await interaction.deferUpdate();
  const left = resetDraw(ctx.db, id);
  const t = findTournament(ctx.db, id)!;
  log.info("1v1 turnuva kurası sıfırlandı", { tournamentId: t.id, by: interaction.user.id, threads: left.threadIds.length });
  const warnings = await cleanupReset(interaction.guild, t, left);
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id);
  if (w) warnings.push(w);
  await interaction.editReply({ ...buildCard(t, cardState(ctx, t)), embeds: [withWarnings(buildCard(t, cardState(ctx, t)).embeds[0]!, warnings)] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva kurası sıfırlandı: ${t.name}`, actorId: interaction.user.id, kind: "warning", lines: [`${entryCount(ctx.db, t.id)} başvuru kaldı`, ...warnings.map((x) => `⚠️ ${x}`)] });
}

async function handleSwapButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  if (t.status !== "open" && t.status !== "closed") return void (await interaction.reply({ ...msg.error("Kura çekilmiş turnuvada oyuncu değiştirilemez. Önce **Kurayı Sıfırla**.", "Değiştirilemedi"), ...EPHEMERAL }));
  await interaction.showModal(buildSwapModal(t));
}

/** Kura öncesi bir başvuranı başkasıyla değiştirir; giren kayıtlı değilse isim + ID ile kaydı açılır (başvuru formuyla aynı yol). */
async function handleSwapForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Oyuncu değiştirilemedi"));
  const query = interaction.fields.getTextInputValue(TV_FIELDS.swapOut);
  const outs = findEntryByIdentity(ctx.db, t.id, query);
  if (outs.length === 0) return void (await fail(`**${query.trim()}** bu turnuvanın başvurularında bulunamadı. Oyun içi ID'sini (#… ile) ya da ismini birebir yaz.`));
  if (outs.length > 1) return void (await fail(`**${query.trim()}** adında ${outs.length} oyuncu var; oyun içi ID'siyle yaz: ${outs.map((o) => o.gameId).join(", ")}.`));
  const out = outs[0]!;
  const user = interaction.fields.getSelectedUsers(TV_FIELDS.swapIn, true).first();
  if (!user) return void (await fail("Girecek oyuncuyu seç."));
  if (user.bot) return void (await fail("Bot hesabı turnuvaya giremez."));

  let player = findActiveByUser(ctx.db, interaction.guildId, user.id);
  let created = false;
  if (player?.status !== "approved") {
    const rawName = interaction.fields.getTextInputValue(TV_FIELDS.swapName).trim();
    const rawId = interaction.fields.getTextInputValue(TV_FIELDS.swapId).trim();
    if (!player && (!rawName || !rawId)) return void (await fail(`${userMention(user.id)} veritabanında yok; oyun içi **isim** ve **ID** alanlarını da doldur.`));
    let gameName = player?.gameName ?? "";
    let gameId = player?.gameId ?? "";
    if (!player) {
      const name = validateGameName(rawName);
      if (!name.ok) return void (await fail(name.error));
      const gid = validateGameId(rawId);
      if (!gid.ok) return void (await fail(gid.error));
      const owner = findActiveByGameId(ctx.db, interaction.guildId, gid.value);
      if (owner && owner.discordUserId !== user.id) return void (await fail(`**${gid.value}** ID'si başka bir hesapta kayıtlı (${userMention(owner.discordUserId)}).`));
      gameName = name.value;
      gameId = gid.value;
    }
    try {
      player = insertApproved(ctx.db, { guildId: interaction.guildId, discordUserId: user.id, gameName, gameId, position: player?.position ?? null, addedBy: interaction.user.id });
      created = true;
    } catch (err) {
      if (err instanceof DuplicateRegistrationError) return void (await fail("Bu hesap ya da ID az önce kaydedildi; tekrar dene."));
      throw err;
    }
    log.info("1v1 turnuva oyuncu değişimiyle oyuncu kaydı açıldı", { playerId: player.id, userId: user.id, tournamentId: t.id, by: interaction.user.id });
  }
  replaceEntry(ctx.db, t.id, out.playerId, player!.id);
  log.info("1v1 turnuva oyuncu değiştirildi", { tournamentId: t.id, outPlayerId: out.playerId, inPlayerId: player!.id, by: interaction.user.id });
  const warnings: string[] = [];
  if (created) warnings.push(...(await welcomeAddedPlayer(interaction.guild, ctx, player!, null)));
  const w = await refreshApplyPanel(ctx, interaction.guild, t.id);
  if (w) warnings.push(w);
  const outDiscord = findById(ctx.db, out.playerId)?.discordUserId;
  const lines = [
    `➖ Çıktı: **${out.gameName} ${out.gameId}**${outDiscord ? ` (${userMention(outDiscord)})` : ""}`,
    `➕ Girdi: **${player!.gameName} ${player!.gameId}** (${userMention(user.id)})${created ? " · oyuncu kaydı açıldı" : ""}`,
    `Oyuncu sayısı: **${entryCount(ctx.db, t.id)}**`,
  ];
  await interaction.editReply({ embeds: [withWarnings(ui.success("Oyuncu değiştirildi", lines.join("\n")), warnings)] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva oyuncu değişikliği: ${t.name}`, actorId: interaction.user.id, lines: [...lines, ...warnings.map((x) => `⚠️ ${x}`)] });
}

// ---------------------------------------------------------------- Sonuç düzeltme (yetkili yanlış galip seçtiyse; 2026-10-16)

async function handleCorrectAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  const list = correctableMatches(ctx.db, t.id);
  if (list.length === 0) {
    return void (await interaction.reply({ ...msg.info("Düzeltilebilir sonuç yok", "Yalnızca bu turun ya da bir önceki turun kesinleşmiş maçları düzeltilebilir; önceki turda galibin sonraki maçı oynandıysa o sonuç artık değişmez."), ...EPHEMERAL }));
  }
  const items = list.map((m) => {
    const n = matchNames(ctx, m);
    return { id: m.id, label: `${roundText(t, m.round)} · ${n.p1} vs ${n.p2}`, description: `Şu an: ${playerInfo(ctx, m.winner).name} tur atladı (${m.forfeit ? "hükmen" : `${m.p1Score ?? "-"}-${m.p2Score ?? "-"}`})` };
  });
  await interaction.reply({
    embeds: [ui.warning("Hangi sonuç düzeltilsin?", "Yanlış girilmiş sonucu seç. Galip değişirse sonraki tur maçında eski galibin yerine doğru oyuncu girer, o maçın alt başlığı yeni oyuncuyla yeniden açılır.")],
    components: buildCorrectionPicker(t, items),
    ...EPHEMERAL,
  });
}

async function handleCorrectPick(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  correctionTarget(ctx.db, matchId);
  const n = matchNames(ctx, x.m);
  const now = x.m.forfeit ? "hükmen" : `${n.p1} ${x.m.p1Score ?? "-"} - ${x.m.p2Score ?? "-"} ${n.p2}`;
  await interaction.update({
    embeds: [ui.warning(`${roundText(x.t, x.m.round)} · ${n.p1} vs ${n.p2}`, `Şu anki sonuç: **${playerInfo(ctx, x.m.winner).name}** tur atladı (${now}).\nDoğru sonucu gir: skoru yeniden yaz ya da galibi seç.`)],
    components: [buildCorrectionActions(x.m, n)],
  });
}

async function handleCorrectScoreButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  correctionTarget(ctx.db, matchId);
  await interaction.showModal(buildCorrectionScoreModal(x.m, matchNames(ctx, x.m)));
}

async function handleCorrect(interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number, how: "score" | number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  if (interaction.isModalSubmit()) await interaction.deferReply(EPHEMERAL);
  else await interaction.deferUpdate();
  const before = playerInfo(ctx, x.m.winner).name;
  let decision: { kind: "score"; p1Score: number; p2Score: number } | { kind: "forfeit"; winner: number };
  if (how === "score" && interaction.isModalSubmit()) {
    const s1 = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.p1));
    const s2 = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.p2));
    const problem = scoreProblem(s1, s2);
    if (problem) return void (await interaction.editReply(msg.error(problem, "Sonuç düzeltilemedi")));
    decision = { kind: "score", p1Score: s1!, p2Score: s2! };
  } else if (typeof how === "number") decision = { kind: "forfeit", winner: how };
  else return await invalid(interaction);
  const r = correctResult(ctx.db, matchId, interaction.user.id, decision);
  const warnings = await afterCorrection(ctx, interaction.guild, r);
  const after = playerInfo(ctx, r.match.winner).name;
  const lines = [
    `${roundText(x.t, r.match.round)}: ${resultLine(ctx, r.match)}`,
    r.winnerChanged ? `Tur atlayan **${before}** yerine **${after}** oldu.` : `Tur atlayan değişmedi (**${after}**).`,
    ...(r.next ? [isBye(r.next) ? `**${after}** sonraki turu bay geçer.` : `Sonraki maç: **${matchNames(ctx, r.next).p1} vs ${matchNames(ctx, r.next).p2}** (alt başlığı yeni oyuncuyla açıldı).`] : []),
  ];
  await interaction.editReply({ embeds: [withWarnings(ui.success("Sonuç düzeltildi", lines.join("\n")), warnings)], components: [] });
  await audit(ctx, interaction.guild, { action: `1v1 turnuva sonucu düzeltildi: ${x.t.name}`, actorId: interaction.user.id, kind: "warning", lines: [...lines, ...warnings.map((w) => `⚠️ ${w}`)] });
}

/** Fikstür görsellerini, ağacı ve açılamamış alt başlıkları yeniden dener. */
async function handleRefresh(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.deferReply(EPHEMERAL);
  const warnings: string[] = [];
  if (t.status === "running") {
    warnings.push(...(await publishRound(ctx, interaction.guild, t, t.currentRound)));
    warnings.push(...(await openRoundThreads(ctx, interaction.guild, t, t.currentRound)));
  }
  await refreshBracket(ctx, interaction.guild, t.id);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Fikstür yenilendi", "Tur fikstürü, eleme ağacı ve eksik alt başlıklar yeniden denendi."), warnings)] });
}

// ---------------------------------------------------------------- Başvuru

async function handleApply(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  if (t.status !== "open") return void (await interaction.reply({ ...msg.error("Bu turnuvanın başvuruları kapalı.", "Başvuru yapılamadı"), ...EPHEMERAL }));
  const existing = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (!existing) return void (await interaction.showModal(buildApplyModal(t)));
  await interaction.deferReply(EPHEMERAL);
  // onay bekleyen eski kayıt (eski sistemden) bilgisiyle onaylanır; ayrı form gerekmez
  const player = existing.status === "approved" ? existing : insertApproved(ctx.db, { guildId: interaction.guildId, discordUserId: interaction.user.id, gameName: existing.gameName, gameId: existing.gameId, position: existing.position, addedBy: interaction.user.id });
  await join(interaction, ctx, t, player, false);
}

async function handleApplyForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Başvuru yapılamadı"));
  if (t.status !== "open") return void (await fail("Bu turnuvanın başvuruları kapandı."));
  let player = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  let created = false;
  if (player?.status !== "approved") {
    const name = validateGameName(interaction.fields.getTextInputValue(TV_FIELDS.gameName));
    if (!name.ok) return void (await fail(name.error));
    const gameId = validateGameId(interaction.fields.getTextInputValue(TV_FIELDS.gameId));
    if (!gameId.ok) return void (await fail(gameId.error));
    const owner = findActiveByGameId(ctx.db, interaction.guildId, gameId.value);
    if (owner && owner.discordUserId !== interaction.user.id) {
      return void (await fail(`**${gameId.value}** ID'si başka bir hesapta kayıtlı (${userMention(owner.discordUserId)}). ID'ni kontrol et; hata varsa yetkililere yaz.`));
    }
    try {
      player = insertApproved(ctx.db, { guildId: interaction.guildId, discordUserId: interaction.user.id, gameName: player?.gameName ?? name.value, gameId: player?.gameId ?? gameId.value, position: player?.position ?? null, addedBy: interaction.user.id });
      created = true;
    } catch (err) {
      if (err instanceof DuplicateRegistrationError) return void (await fail("Bu hesap ya da ID az önce kaydedildi; tekrar dene."));
      throw err;
    }
    log.info("1v1 turnuva başvurusuyla oyuncu kaydı açıldı", { playerId: player.id, userId: interaction.user.id, tournamentId: t.id });
    const warnings = await welcomeAddedPlayer(interaction.guild, ctx, player, null);
    if (warnings.length > 0) log.warn("Turnuva kaydı sonrası uyarılar", { playerId: player.id, warnings });
  }
  await join(interaction, ctx, t, player!, created);
}

async function join(interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">, ctx: AppContext, t: Tournament, player: Player, created: boolean): Promise<void> {
  addEntry(ctx.db, t.id, player.id);
  log.info("1v1 turnuva başvurusu", { tournamentId: t.id, playerId: player.id });
  await refreshApplyPanel(ctx, interaction.guild, t.id);
  const lines = [`**${player.gameName} ${player.gameId}** olarak **${t.name}** turnuvasına başvurdun.`, "Başvurular kapanınca kura çekilir; maçın için alt başlık açılınca etiketleneceksin."];
  if (created) lines.push("", "🪪 Oyuncu kaydın da açıldı; turnuva maçların /profil'inde görünecek.");
  await interaction.editReply(msg.success("Başvurun alındı", lines.join("\n")));
}

async function handleWithdraw(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const t = await requireTournament(interaction, ctx, id);
  if (!t) return;
  const player = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  await interaction.deferReply(EPHEMERAL);
  if (!player || !removeEntry(ctx.db, t.id, player.id)) return void (await interaction.editReply(msg.info("Bu turnuvaya başvurun yok")));
  log.info("1v1 turnuva başvurusu geri çekildi", { tournamentId: t.id, playerId: player.id });
  await refreshApplyPanel(ctx, interaction.guild, t.id);
  await interaction.editReply(msg.success("Başvurun geri çekildi", `**${t.name}** başvurun silindi. Başvurular açıkken tekrar başvurabilirsin.`));
}

// ---------------------------------------------------------------- Maç

async function requireMatch(interaction: Replyable, ctx: AppContext, matchId: number): Promise<{ m: TMatch; t: Tournament } | null> {
  const m = findTMatch(ctx.db, matchId);
  const t = m ? findTournament(ctx.db, m.tournamentId) : null;
  if (!m || !t || t.guildId !== interaction.guildId || isBye(m)) {
    await interaction.reply({ ...msg.error("Maç bulunamadı."), ...EPHEMERAL });
    return null;
  }
  return { m, t };
}

const staffOf = (interaction: Replyable, ctx: AppContext) => isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId)) || isMainAdmin(interaction.member, ctx.db);
const playerOf = (interaction: Replyable, ctx: AppContext) => findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
const STAFF_ONLY = msg.error("Bunu yalnızca yetkililer yapabilir.", "Yetki yok");

async function handleReportButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  const me = playerOf(interaction, ctx);
  if (!me || !isSide(x.m, me.id)) return void (await interaction.reply({ ...msg.error("Sonucu yalnızca bu maçın oyuncuları bildirir.", "Yetki yok"), ...EPHEMERAL }));
  if (x.m.status === "done") return void (await interaction.reply({ ...msg.info("Bu maçın sonucu kesinleşti"), ...EPHEMERAL }));
  const opp = playerInfo(ctx, x.m.p1 === me.id ? x.m.p2 : x.m.p1);
  await interaction.showModal(buildReportModal(x.m, opp.name));
}

async function handleReportForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  await interaction.deferReply(EPHEMERAL);
  const me = playerOf(interaction, ctx);
  if (!me) return void (await interaction.editReply(msg.error("Sonucu yalnızca bu maçın oyuncuları bildirir.", "Yetki yok")));
  const own = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.own));
  const their = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.their));
  const problem = scoreProblem(own, their);
  if (problem) return void (await interaction.editReply(msg.error(problem, "Skor kaydedilemedi")));
  const m = reportScore(ctx.db, matchId, me.id, own!, their!);
  log.info("1v1 turnuva skoru bildirildi", { matchId, by: me.id, p1: m.p1Score, p2: m.p2Score });
  await postReport(ctx, interaction.guild, m);
  await interaction.editReply(msg.success("Skor bildirildi", `**${own} - ${their}**. Rakibin onaylayınca kesinleşir.`));
}

async function finishDecision(interaction: Replyable, ctx: AppContext, r: DecideResult, title: string): Promise<void> {
  const warnings = await afterDecision(ctx, interaction.guild, r);
  const winner = playerInfo(ctx, r.match.winner).name;
  const extra = r.finished ? ` 🏆 Turnuva bitti, şampiyon **${winner}**.` : r.newRound !== null ? " Tur tamamlandı; sıradaki turun fikstürü atıldı." : "";
  await interaction.editReply({ embeds: [withWarnings(ui.success(title, `**${winner}** tur atladı.${extra}`), warnings)], components: [] });
}

async function handleConfirm(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  const me = playerOf(interaction, ctx);
  const staff = staffOf(interaction, ctx);
  const opponentOfReporter = me !== null && isSide(x.m, me.id) && x.m.reportedBy !== null && x.m.reportedBy !== me.id;
  if (!opponentOfReporter && !staff) {
    const text = me && x.m.reportedBy === me.id ? "Kendi bildirdiğin skoru onaylayamazsın; rakibin ya da bir yetkili onaylar." : "Skoru yalnızca bildirenin rakibi ya da bir yetkili onaylar.";
    return void (await interaction.reply({ ...msg.error(text, "Yetki yok"), ...EPHEMERAL }));
  }
  await interaction.deferReply(EPHEMERAL);
  const r = decideMatch(ctx.db, matchId, interaction.user.id, { kind: "confirm" });
  log.info("1v1 turnuva sonucu onaylandı", { matchId, by: interaction.user.id, staff: !opponentOfReporter });
  await finishDecision(interaction, ctx, r, "Sonuç onaylandı");
  if (!opponentOfReporter) await audit(ctx, interaction.guild, { action: `1v1 turnuva sonucu onaylandı (yetkili): ${x.t.name}`, actorId: interaction.user.id, lines: [resultLine(ctx, r.match)] });
}

function resultLine(ctx: AppContext, m: TMatch): string {
  const n = matchNames(ctx, m);
  return m.forfeit ? `${n.p1} vs ${n.p2} · hükmen: ${playerInfo(ctx, m.winner).name}` : `${n.p1} ${m.p1Score}-${m.p2Score} ${n.p2}`;
}

async function handleFixButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  if (!staffOf(interaction, ctx)) return void (await interaction.reply({ ...STAFF_ONLY, ...EPHEMERAL }));
  if (x.m.status === "done") return void (await interaction.reply({ ...msg.info("Bu maçın sonucu kesinleşti"), ...EPHEMERAL }));
  await interaction.showModal(buildFixModal(x.m, matchNames(ctx, x.m)));
}

async function handleFixForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  if (!staffOf(interaction, ctx)) return void (await interaction.reply({ ...STAFF_ONLY, ...EPHEMERAL }));
  await interaction.deferReply(EPHEMERAL);
  const s1 = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.p1));
  const s2 = parseGoals(interaction.fields.getTextInputValue(TV_FIELDS.p2));
  const problem = scoreProblem(s1, s2);
  if (problem) return void (await interaction.editReply(msg.error(problem, "Skor kaydedilemedi")));
  const r = decideMatch(ctx.db, matchId, interaction.user.id, { kind: "score", p1Score: s1!, p2Score: s2! });
  log.info("1v1 turnuva skoru yetkili tarafından yazıldı", { matchId, by: interaction.user.id, s1, s2 });
  await finishDecision(interaction, ctx, r, "Skor yazıldı");
  await audit(ctx, interaction.guild, { action: `1v1 turnuva skoru yazıldı (yetkili): ${x.t.name}`, actorId: interaction.user.id, lines: [resultLine(ctx, r.match)] });
}

async function handleForfeitButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  if (!staffOf(interaction, ctx)) return void (await interaction.reply({ ...STAFF_ONLY, ...EPHEMERAL }));
  if (x.m.status === "done") return void (await interaction.reply({ ...msg.info("Bu maçın sonucu kesinleşti"), ...EPHEMERAL }));
  await interaction.reply({
    embeds: [ui.warning("Hükmen kime verilsin?", "Gelmeyen / kurallara uymayan oyuncu elenir, seçtiğin oyuncu tur atlar. Kesinleşen sonuç **geri alınamaz**; dikkatli seç.")],
    components: [buildForfeitPicker(x.m, matchNames(ctx, x.m))],
    ...EPHEMERAL,
  });
}

async function handleForfeit(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, winner: number): Promise<void> {
  const x = await requireMatch(interaction, ctx, matchId);
  if (!x) return;
  if (!staffOf(interaction, ctx)) return void (await interaction.reply({ ...STAFF_ONLY, ...EPHEMERAL }));
  await interaction.deferUpdate();
  const r = decideMatch(ctx.db, matchId, interaction.user.id, { kind: "forfeit", winner });
  log.info("1v1 turnuva hükmen", { matchId, winner, by: interaction.user.id });
  await finishDecision(interaction, ctx, r, "Hükmen verildi");
  await audit(ctx, interaction.guild, { action: `1v1 turnuva hükmen: ${x.t.name}`, actorId: interaction.user.id, lines: [resultLine(ctx, r.match)] });
}
