// İsim/ID değişikliği talebi (oyuncu): kayıt panelindeki "İsim/ID Değişikliği İste" → form (yeni isim / yeni ID / sebep) →
// yetkili kanalına kart → Onayla (isim/ID + takma ad + ID kartı güncellenir, sezon hakkı düşer) / Reddet. Sezonda 1 hak.
// Takım başvurusunda kayıtlı oyuncuların ID'si sorulmaz (2026-10-09); kaptan başvuru kartındaki "ID Değiştir" ile kadrodaki
// bir oyuncu adına aynı talebi açar (yetkili onayı ve sezonda 1 hak aynen geçerli).
// customId'ler: kimlik:iste | kimlik:form | kimlik:takim:<başvuru> | kimlik:takimform:<başvuru> | kimlik:onay:<talep> | kimlik:red:<talep>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  userMention,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  IdentityRequestExistsError,
  createIdentityRequest,
  decideIdentityRequest,
  deletePendingIdentityRequest,
  findIdentityRequest,
  findPendingIdentityRequest,
  reopenIdentityRequest,
  setIdentityRequestMessage,
  type IdentityRequest,
} from "../../db/identity.ts";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, findById, setIdentityChangeSeason, updateIdentity, type Player } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { findApplicationById, getRoster } from "../../db/teams.ts";
import { upsertIdCard } from "../../kayit/idCard.ts";
import { GAME_NAME_MAX, validateGameId, validateGameName } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { audit } from "../audit.ts";
import { setMemberNickname } from "../nickname.ts";
import { isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, UI_COLORS, msg, ui, withWarnings } from "../ui.ts";

export const KIMLIK_IDS = {
  request: "kimlik:iste",
  form: "kimlik:form",
  team: (appId: number) => `kimlik:takim:${appId}`,
  teamForm: (appId: number) => `kimlik:takimform:${appId}`,
  approve: (id: number) => `kimlik:onay:${id}`,
  reject: (id: number) => `kimlik:red:${id}`,
} as const;
const FIELDS = { name: "isim", id: "id", reason: "sebep", player: "oyuncu" } as const;

/** Takım başvurusu cevabının altındaki küçük "ID Değiştir" butonu. */
export function teamIdChangeRow(appId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KIMLIK_IDS.team(appId)).setLabel("ID Değiştir").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
  );
}

export const kimlikHandler: ComponentHandler = {
  prefix: "kimlik",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    const n = arg ? Number.parseInt(arg, 10) : Number.NaN;
    if (action === "iste" && interaction.isButton()) return handleRequestButton(interaction, ctx);
    if (action === "form" && interaction.isModalSubmit()) return handleForm(interaction, ctx);
    if (action === "takim" && interaction.isButton() && Number.isInteger(n)) return handleTeamButton(interaction, ctx, n);
    if (action === "takimform" && interaction.isModalSubmit() && Number.isInteger(n)) return handleTeamForm(interaction, ctx, n);
    if (action === "onay" && interaction.isButton() && Number.isInteger(n)) return handleDecision(interaction, ctx, n, true);
    if (action === "red" && interaction.isButton() && Number.isInteger(n)) return handleDecision(interaction, ctx, n, false);
    log.warn("Geçersiz kimlik customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

type Eligible = { player: Player; seasonNumber: number } | { error: ReturnType<typeof msg.error> };

function eligible(ctx: AppContext, guildId: string, userId: string): Eligible {
  const player = findActiveByUser(ctx.db, guildId, userId);
  if (!player || player.status !== "approved") return { error: msg.error("Onaylı bir kaydın yok.", "Talep açılamadı") };
  return eligiblePlayer(ctx, guildId, player, true);
}

/** Talep açılabilir mi: sezon var, bu sezon hak kullanılmamış, bekleyen talep yok. `own` = kişi kendisi için mi istiyor (metin). */
function eligiblePlayer(ctx: AppContext, guildId: string, player: Player, own: boolean): Eligible {
  const season = getCurrentSeason(ctx.db, guildId);
  if (!season) return { error: msg.error("Sezon yok.", "Talep açılamadı") };
  const who = own ? "" : `**${player.gameName}** `;
  if (player.identityChangeSeason === season.number) return { error: msg.error(`${who}Bu sezon isim/ID değişikliği hakkı kullanıldı (sezonda 1 hak). Zorunlu durumda yetkililere yaz.`, "Hak yok") };
  if (findPendingIdentityRequest(ctx.db, player.id)) return { error: msg.info(`${who}Zaten bekleyen bir isim/ID talebi var`, "Yetkili karar verince haber verilir.") };
  return { player, seasonNumber: season.number };
}

async function handleRequestButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!settings.staffChannelId) return void (await interaction.reply({ ...msg.error("Yetkili kanalı ayarlı değil."), ...EPHEMERAL }));
  const e = eligible(ctx, interaction.guildId, interaction.user.id);
  if ("error" in e) return void (await interaction.reply({ ...e.error, ...EPHEMERAL }));
  const modal = new ModalBuilder()
    .setCustomId(KIMLIK_IDS.form)
    .setTitle("İsim/ID Değişikliği İste")
    .addLabelComponents(
      new LabelBuilder().setLabel("Yeni oyun içi isim").setDescription(`Şu an: ${e.player.gameName}. Değişmeyecekse boş bırak.`.slice(0, 100)).setTextInputComponent(new TextInputBuilder().setCustomId(FIELDS.name).setStyle(TextInputStyle.Short).setMaxLength(GAME_NAME_MAX).setRequired(false)),
      new LabelBuilder().setLabel("Yeni oyun içi ID").setDescription(`Şu an: ${e.player.gameId}. Değişmeyecekse boş bırak.`.slice(0, 100)).setTextInputComponent(new TextInputBuilder().setCustomId(FIELDS.id).setStyle(TextInputStyle.Short).setMaxLength(13).setPlaceholder("#c48f57").setRequired(false)),
      new LabelBuilder().setLabel("Sebep").setDescription("Neden değişiyor? (yetkili görür)").setTextInputComponent(new TextInputBuilder().setCustomId(FIELDS.reason).setStyle(TextInputStyle.Paragraph).setMinLength(5).setMaxLength(300).setRequired(true)),
    );
  await interaction.showModal(modal);
}

function requestEmbed(req: IdentityRequest, player: Player, decision?: { by: string; approved: boolean; warnings?: string[] }): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(decision ? (decision.approved ? UI_COLORS.success : UI_COLORS.error) : UI_COLORS.warning)
    .setTitle(`🪪 İsim/ID Değişikliği Talebi #${req.id}`)
    .addFields(
      { name: "Oyuncu", value: `${userMention(player.discordUserId)} · ${player.gameName}${player.gameId}`, inline: false },
      { name: "Yeni isim", value: req.newName ?? "— (değişmiyor)", inline: true },
      { name: "Yeni ID", value: req.newId ?? "— (değişmiyor)", inline: true },
      { name: "Sebep", value: req.reason, inline: false },
      { name: "Durum", value: decision ? (decision.approved ? `✅ Onaylandı — ${userMention(decision.by)}` : `❌ Reddedildi — ${userMention(decision.by)}`) : "⏳ Onay bekliyor (sezonda 1 hak)", inline: false },
    )
    .setFooter({ text: "TYL Lig Botu" })
    .setTimestamp();
  if (decision?.warnings && decision.warnings.length > 0) embed.addFields({ name: "Uyarılar", value: decision.warnings.map((w) => `⚠️ ${w}`).join("\n") });
  return embed;
}

async function handleForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const e = eligible(ctx, interaction.guildId, interaction.user.id);
  if ("error" in e) return void (await interaction.editReply(e.error));
  const reason = interaction.fields.getTextInputValue(FIELDS.reason).trim();
  const done = await openRequest(interaction, ctx, e.player, e.seasonNumber, reason);
  if (done) {
    await interaction.editReply(msg.success("Talep gönderildi", "Yetkili onaylayınca isim/ID, takma adın ve ID kartın güncellenir. Bu sezonki tek hakkın onayla birlikte kullanılmış sayılır."));
  }
}

/**
 * Formdaki yeni isim / yeni ID'yi doğrular, talebi açar ve yetkili kanalına kartı atar. Hata olursa cevabı kendisi
 * yazar ve false döner (cevap ertelenmiş olmalı).
 */
async function openRequest(
  interaction: ModalSubmitInteraction<"cached">,
  ctx: AppContext,
  player: Player,
  seasonNumber: number,
  reason: string,
): Promise<boolean> {
  const e = { player, seasonNumber };
  const fail = async (text: string) => {
    await interaction.editReply(msg.error(text, "Talep açılamadı"));
    return false;
  };
  const rawName = interaction.fields.getTextInputValue(FIELDS.name).trim();
  const rawId = interaction.fields.getTextInputValue(FIELDS.id).trim();
  if (!rawName && !rawId) return fail("Yeni isim ya da yeni ID'den en az birini yaz.");
  let newName: string | null = null;
  let newId: string | null = null;
  if (rawName) {
    const v = validateGameName(rawName);
    if (!v.ok) return fail(v.error);
    if (v.value !== e.player.gameName) newName = v.value;
  }
  if (rawId) {
    const v = validateGameId(rawId);
    if (!v.ok) return fail(v.error);
    if (v.value !== e.player.gameId) newId = v.value;
    const other = newId ? findActiveByGameId(ctx.db, interaction.guildId, newId) : null;
    if (other && other.id !== e.player.id) return fail(`**${newId}** ID'si başka bir kayıtta kullanılıyor.`);
  }
  if (!newName && !newId) return fail("Girdiğin bilgiler zaten kayıtlı olanla aynı.");
  let req: IdentityRequest;
  try {
    req = createIdentityRequest(ctx.db, { playerId: e.player.id, seasonNumber: e.seasonNumber, newName, newId, reason });
  } catch (err) {
    if (err instanceof IdentityRequestExistsError) return fail(err.message);
    throw err;
  }
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  let posted = false;
  try {
    const channel = await interaction.guild.channels.fetch(settings.staffChannelId!);
    if (channel && channel.isTextBased() && channel.isSendable()) {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KIMLIK_IDS.approve(req.id)).setLabel("Onayla").setEmoji("✅").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(KIMLIK_IDS.reject(req.id)).setLabel("Reddet").setEmoji("❌").setStyle(ButtonStyle.Danger),
      );
      const sent = await channel.send({ embeds: [requestEmbed(req, e.player)], components: [row] });
      setIdentityRequestMessage(ctx.db, req.id, sent.id);
      posted = true;
    }
  } catch (err) {
    log.error("Kimlik talebi yetkili kanalına gönderilemedi", { err, requestId: req.id });
  }
  if (!posted) {
    // Yetkililere ulaşmayan talep açık kalsaydı kimse karar veremez, oyuncu da yeni talep açamazdı: geri al, söyle.
    deletePendingIdentityRequest(ctx.db, req.id);
    return fail("Talebin yetkili kanalına iletilemedi. Yetkililere haber ver ve daha sonra tekrar dene.");
  }
  log.info("İsim/ID değişikliği talebi", { requestId: req.id, playerId: e.player.id, newName, newId, by: interaction.user.id });
  return true;
}

// ---------------------------------------------------------------- Takım başvurusundan (kaptan, kadrodaki oyuncu adına)

/** Başvurunun C1/C2'si mi ve başvuru bu sezonun bekleyen / onaylı başvurusu mu; değilse hata metni. */
function teamProblem(ctx: AppContext, guildId: string, userId: string, appId: number): string | null {
  const app = findApplicationById(ctx.db, appId);
  const season = getCurrentSeason(ctx.db, guildId);
  if (!app || app.guildId !== guildId || !season || app.seasonId !== season.id || (app.status !== "pending" && app.status !== "approved")) {
    return "Bu başvuru artık geçerli değil.";
  }
  const me = getRoster(ctx.db, appId).find((m) => m.discordUserId === userId);
  if (!me || me.role === "player") return "Kadrodaki oyuncular için ID değişikliğini yalnızca takımın C1/C2 kaptanı bildirebilir.";
  return null;
}

async function handleTeamButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!settings.staffChannelId) return void (await interaction.reply({ ...msg.error("Yetkili kanalı ayarlı değil."), ...EPHEMERAL }));
  const problem = teamProblem(ctx, interaction.guildId, interaction.user.id, appId);
  if (problem) return void (await interaction.reply({ ...msg.error(problem, "Talep açılamadı"), ...EPHEMERAL }));
  const roster = getRoster(ctx.db, appId);
  const select = new StringSelectMenuBuilder()
    .setCustomId(FIELDS.player)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(roster.slice(0, 25).map((m) => ({ label: `${m.gameName} ${m.gameId}`.slice(0, 100), value: String(m.playerId) })));
  const modal = new ModalBuilder()
    .setCustomId(KIMLIK_IDS.teamForm(appId))
    .setTitle("Oyuncunun İsim/ID'sini Değiştir")
    .addLabelComponents(
      new LabelBuilder().setLabel("Oyuncu").setDescription("Kayıttaki bilgisi değişecek kadro üyesi").setStringSelectMenuComponent(select),
      new LabelBuilder().setLabel("Yeni oyun içi ID").setDescription("Değişmeyecekse boş bırak.").setTextInputComponent(new TextInputBuilder().setCustomId(FIELDS.id).setStyle(TextInputStyle.Short).setMaxLength(13).setPlaceholder("#c48f57").setRequired(false)),
      new LabelBuilder().setLabel("Yeni oyun içi isim").setDescription("Değişmeyecekse boş bırak.").setTextInputComponent(new TextInputBuilder().setCustomId(FIELDS.name).setStyle(TextInputStyle.Short).setMaxLength(GAME_NAME_MAX).setRequired(false)),
    );
  await interaction.showModal(modal);
}

async function handleTeamForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Talep açılamadı"));
  // Form açıkken başvuru reddedilmiş / kişi kaptanlıktan çıkmış olabilir: yeniden kontrol.
  const problem = teamProblem(ctx, interaction.guildId, interaction.user.id, appId);
  if (problem) return void (await fail(problem));
  let picked: string | undefined;
  try {
    picked = interaction.fields.getStringSelectValues(FIELDS.player)[0];
  } catch {
    picked = undefined;
  }
  const entry = getRoster(ctx.db, appId).find((m) => String(m.playerId) === picked);
  if (!entry) return void (await fail("Seçilen oyuncu artık bu kadroda değil."));
  const player = findById(ctx.db, entry.playerId);
  if (!player || player.status !== "approved") return void (await fail("Seçilen oyuncunun onaylı kaydı yok."));
  const e = eligiblePlayer(ctx, interaction.guildId, player, player.discordUserId === interaction.user.id);
  if ("error" in e) return void (await interaction.editReply(e.error));
  const app = findApplicationById(ctx.db, appId)!;
  const reason = `${app.name} takım başvurusundan kaptan ${userMention(interaction.user.id)} bildirdi.`;
  if (await openRequest(interaction, ctx, player, e.seasonNumber, reason)) {
    await interaction.editReply(
      msg.success("Talep gönderildi", `Yetkili onaylayınca **${player.gameName}** oyuncusunun isim/ID'si, takma adı ve ID kartı güncellenir; oyuncuya DM ile haber verilir. Oyuncunun bu sezonki tek değişiklik hakkı onayla birlikte kullanılmış sayılır.`),
    );
  }
}

async function handleDecision(interaction: ButtonInteraction<"cached">, ctx: AppContext, requestId: number, approve: boolean): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) return void (await interaction.reply({ ...msg.error("Bu işlem için yetkin yok.", "Yetki yok"), ...EPHEMERAL }));
  const req = findIdentityRequest(ctx.db, requestId);
  const player = req ? findById(ctx.db, req.playerId) : null;
  if (!req || !player) return void (await interaction.reply({ ...msg.error("Talep bulunamadı."), ...EPHEMERAL }));
  if (req.status !== "pending") return void (await interaction.reply({ ...msg.info("Bu talep zaten karara bağlandı"), ...EPHEMERAL }));
  await interaction.deferUpdate();
  // Önce talep sahiplenilir: Onayla ile Reddet aynı anda basılırsa yalnızca biri işler (isim değişip talep "reddedildi" kalmasın).
  if (!decideIdentityRequest(ctx.db, requestId, interaction.user.id, approve ? "approved" : "rejected")) return void (await interaction.followUp({ ...msg.info("Talep az önce karara bağlandı"), ...EPHEMERAL }));
  const warnings: string[] = [];
  if (approve) {
    const newName = req.newName ?? player.gameName;
    const newId = req.newId ?? player.gameId;
    try {
      if (!updateIdentity(ctx.db, player.id, newName, newId)) {
        reopenIdentityRequest(ctx.db, requestId);
        return void (await interaction.followUp({ ...msg.error("Kayıt artık onaylı değil."), ...EPHEMERAL }));
      }
    } catch (err) {
      reopenIdentityRequest(ctx.db, requestId);
      if (err instanceof DuplicateRegistrationError) return void (await interaction.followUp({ ...msg.error(`**${newId}** ID'si başka bir kayıtta kullanılıyor; talep uygulanamadı.`), ...EPHEMERAL }));
      throw err;
    }
    setIdentityChangeSeason(ctx.db, player.id, req.seasonNumber);
    if (req.newName) {
      const member = await interaction.guild.members.fetch(player.discordUserId).catch(() => null);
      if (!member) warnings.push("Oyuncu sunucuda bulunamadı; takma ad güncellenemedi.");
      else {
        const w = await setMemberNickname(member, newName, `İsim değişikliği talebi #${req.id}`);
        if (w) warnings.push(w);
      }
    }
    const updated = findById(ctx.db, player.id) ?? player;
    const w = await upsertIdCard(interaction.guild, ctx, settings, updated);
    if (w) warnings.push(w);
  }
  log.info("İsim/ID değişikliği talebi karara bağlandı", { requestId, approved: approve, by: interaction.user.id, warnings });
  const fresh = findIdentityRequest(ctx.db, requestId)!;
  await interaction.message.edit({ embeds: [requestEmbed(fresh, findById(ctx.db, player.id) ?? player, { by: interaction.user.id, approved: approve, warnings })], components: [] }).catch(() => null);
  const user = await interaction.client.users.fetch(player.discordUserId).catch(() => null);
  if (user) {
    await user
      .send({ embeds: [approve ? ui.success("İsim/ID değişikliğin onaylandı", `Yeni bilgin: **${(findById(ctx.db, player.id) ?? player).gameName}${(findById(ctx.db, player.id) ?? player).gameId}**`) : ui.error("İsim/ID değişikliğin reddedildi", "Sorun için yetkililere yazabilirsin.")] })
      .catch(() => warnings.push("Oyuncuya DM gönderilemedi (DM kapalı)."));
  }
  await interaction.followUp({ embeds: [withWarnings(approve ? ui.success("Talep onaylandı") : ui.info("Talep reddedildi"), warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: approve ? "İsim/ID değişikliği onaylandı" : "İsim/ID değişikliği reddedildi",
    actorId: interaction.user.id,
    kind: approve ? "success" : "info",
    lines: [`**Oyuncu:** ${userMention(player.discordUserId)} · ${player.gameName}${player.gameId} → ${req.newName ?? player.gameName}${req.newId ?? player.gameId} (talep #${req.id})`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}
