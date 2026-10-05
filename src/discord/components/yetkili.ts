// Yetkili paneli akışları. Bütün cevaplar kişiye özel; asıl kayıt log kanalına düşer (audit).
// customId'ler: yetkili:yetki | yetkili:yetkiform | yetkili:liste | yetkili:oyuncu | yetkili:oyuncuform
//               yetkili:takim | yetkili:takimsec | yetkili:takimform:<id> | yetkili:kanal | yetkili:kanal:<grup> | yetkili:kanalform:<grup>
//               yetkili:takimad | yetkili:takimadsec | yetkili:takimadform:<id> (takım adı / logo; onaylı takımda rol adı/ikonu, emoji ve duyuru)

import {
  ChannelType,
  GuildFeature,
  channelMention,
  roleMention,
  userMention,
  type ButtonInteraction,
  type ModalSubmitFields,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { unlink } from "node:fs/promises";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, findById, updateIdentity, updatePosition } from "../../db/players.ts";
import { parsePosition, positionLabel } from "../../kayit/positions.ts";
import { getCurrentSeason, getSeasonById } from "../../db/seasons.ts";
import { getGuildSettings, setGuildSetting } from "../../db/settings.ts";
import { hasGrant, listGrants, setGrants } from "../../db/staff.ts";
import {
  PlayerAlreadyInTeamError,
  TeamNameTakenError,
  findApplicationById,
  getRoster,
  listApplications,
  replaceRoster,
  setTeamEmojiId,
  updateTeamIdentity,
  type TeamApplication,
} from "../../db/teams.ts";
import { imageExtension } from "../../kayit/validation.ts";
import { logoFile, postAnnouncement, teamRenamedPayload } from "../../lig/announce.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { buildTeamStaffEmbed, type TeamDecisionInfo } from "../../takim/staffMessage.ts";
import { LOGO_MAX_BYTES, teamNameKey, validateLogo, validateTeamName } from "../../takim/validation.ts";
import { upsertIdCard } from "../../kayit/idCard.ts";
import { validateGameId, validateGameName } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { applyRoleChanges, ensureTeamRole, roleChangesForApproval, roleChangesForDiff } from "../../takim/roles.ts";
import { resolveRoster, rosterDiff } from "../../takim/roster.ts";
import { rosterLines } from "../../takim/staffMessage.ts";
import { validateRosterSelection } from "../../takim/validation.ts";
import {
  YETKILI_FIELDS,
  YETKILI_IDS,
  buildChannelGroupChooser,
  buildChannelsModal,
  buildPermissionModal,
  buildPlayerModal,
  buildRosterModal,
  buildTeamIdentityModal,
  buildTeamPicker,
} from "../../yetkili/panel.ts";
import { channelSettingsOf, isChannelGroup, type ChannelGroup } from "../../yetkili/channels.ts";
import { findLeagueForTeam } from "../../db/leagues.ts";
import { upsertRulesCard } from "../../kurallar/card.ts";
import { MAIN_ADMIN, PERMISSION_KEYS, isPermission, permissionLabel } from "../../yetkili/permissions.ts";
import { audit } from "../audit.ts";
import { setMemberNickname } from "../nickname.ts";
import { hasPermission, isMainAdmin } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { YETKILI_IDS };

const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const MAIN_ADMIN_ONLY = msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok");

export const yetkiliHandler: ComponentHandler = {
  prefix: "yetkili",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    const appId = arg ? Number.parseInt(arg, 10) : Number.NaN;

    if (action === "yetki" && interaction.isButton()) return handleManageButton(interaction, ctx);
    if (action === "yetkiform" && interaction.isModalSubmit()) return handleManageForm(interaction, ctx);
    if (action === "liste" && interaction.isButton()) return handleList(interaction, ctx);
    if (action === "oyuncu" && interaction.isButton()) return handlePlayerButton(interaction, ctx);
    if (action === "oyuncuform" && interaction.isModalSubmit()) return handlePlayerForm(interaction, ctx);
    if (action === "takim" && interaction.isButton()) return handleTeamButton(interaction, ctx);
    if (action === "takimsec" && interaction.isStringSelectMenu()) return handleTeamSelect(interaction, ctx);
    if (action === "takimform" && interaction.isModalSubmit() && Number.isInteger(appId)) {
      return handleTeamForm(interaction, ctx, appId);
    }
    if (action === "takimad" && interaction.isButton()) return handleTeamIdentityButton(interaction, ctx);
    if (action === "takimadsec" && interaction.isStringSelectMenu()) return handleTeamIdentitySelect(interaction, ctx);
    if (action === "takimadform" && interaction.isModalSubmit() && Number.isInteger(appId)) return handleTeamIdentityForm(interaction, ctx, appId);
    if (action === "kurallar" && interaction.isButton()) return handleRulesCard(interaction, ctx);
    if (action === "kanal" && interaction.isButton() && arg === undefined) return handleChannelsButton(interaction, ctx);
    if (action === "kanal" && interaction.isButton() && isChannelGroup(arg)) return handleChannelsGroup(interaction, ctx, arg);
    if (action === "kanalform" && interaction.isModalSubmit() && isChannelGroup(arg)) return handleChannelsForm(interaction, ctx, arg);

    log.warn("Geçersiz yetkili customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

// ---------------------------------------------------------------- Yetki yönetimi (ana yönetici)

async function handleManageButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) {
    log.warn("Yetkisiz yetki yönetimi denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildPermissionModal());
}

async function handleManageForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  const guildId = interaction.guildId;
  if (!isMainAdmin(interaction.member, ctx.db)) {
    log.warn("Yetkisiz yetki yönetimi denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }

  const target = interaction.fields.getSelectedUsers(YETKILI_FIELDS.user)?.first();
  if (!target) return void (await interaction.reply({ ...msg.error("Kişi seçilmedi."), ...EPHEMERAL }));
  if (target.bot) return void (await interaction.reply({ ...msg.error("Botlara yetki verilmez."), ...EPHEMERAL }));
  if (target.id === interaction.guild.ownerId) {
    await interaction.reply({ ...msg.info("Sunucu sahibi zaten tüm yetkilere sahip"), ...EPHEMERAL });
    return;
  }
  if (hasGrant(ctx.db, guildId, target.id, MAIN_ADMIN)) {
    await interaction.reply({
      ...msg.info(
        "Bu kişi ana yönetici",
        `${userMention(target.id)} ana yönetici; tüm yetkilere zaten sahip. Ana yöneticilik \`/ayar ana-yonetici\` ile yönetilir.`,
      ),
      ...EPHEMERAL,
    });
    return;
  }

  // Boş gönderim (hiçbir yetki seçilmedi) geçerlidir: kişinin tüm yetkileri alınır.
  const selected = optionalSelectValues(interaction.fields, YETKILI_FIELDS.permissions).filter(isPermission);
  const { added, removed } = setGrants(ctx.db, guildId, target.id, PERMISSION_KEYS, selected, interaction.user.id);
  const now = selected.length > 0 ? selected.map(permissionLabel).join("\n") : "— yetki yok";

  if (added.length === 0 && removed.length === 0) {
    await interaction.reply({
      ...msg.info("Değişiklik yok", `${userMention(target.id)} zaten bu yetkilere sahipti.\n${now}`),
      ...EPHEMERAL,
    });
    return;
  }

  log.info("Yetkiler güncellendi", { guildId, userId: target.id, added, removed, by: interaction.user.id });
  const lines = [
    `**Kişi:** ${userMention(target.id)}`,
    ...(added.length > 0 ? [`**Verilen:** ${added.map(permissionLabel).join(", ")}`] : []),
    ...(removed.length > 0 ? [`**Alınan:** ${removed.map(permissionLabel).join(", ")}`] : []),
    `**Şimdiki yetkileri:**\n${now}`,
  ];
  await interaction.reply({ embeds: [ui.success("Yetkiler güncellendi", lines.join("\n"))], ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Yetkiler güncellendi", actorId: interaction.user.id, kind: "success", lines });
}

async function handleList(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) {
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }

  const grants = listGrants(ctx.db, interaction.guildId);
  const mainAdmins = [`${userMention(interaction.guild.ownerId)} (sunucu sahibi)`];
  const byUser = new Map<string, string[]>();
  for (const g of grants) {
    if (g.permission === MAIN_ADMIN) mainAdmins.push(userMention(g.discordUserId));
    else byUser.set(g.discordUserId, [...(byUser.get(g.discordUserId) ?? []), permissionLabel(g.permission)]);
  }
  const staffLines = [...byUser].map(([userId, perms]) => `${userMention(userId)} — ${perms.join(", ")}`);

  const embed = ui.info("📋 Yetkili Listesi").addFields(
    { name: "Ana yöneticiler", value: mainAdmins.join("\n").slice(0, 1024) },
    { name: "Yetkililer", value: (staffLines.length > 0 ? staffLines.join("\n") : "— henüz kimseye yetki verilmedi").slice(0, 1024) },
  );
  await interaction.reply({ embeds: [embed], ...EPHEMERAL });
}

// ---------------------------------------------------------------- Oyuncu isim/ID güncelleme

const PLAYER_FAILED = "Güncelleme yapılamadı";

async function handlePlayerButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "oyuncu-duzenle")) {
    log.warn("Yetkisiz oyuncu düzenleme denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildPlayerModal());
}

/** İsteğe bağlı metin alanı: Discord boş alanı hiç göndermeyebilir ya da "" gönderir; ikisi de "boş" sayılır. */
function optionalText(interaction: ModalSubmitInteraction<"cached">, customId: string): string {
  return interaction.fields.fields.has(customId) ? interaction.fields.getTextInputValue(customId).trim() : "";
}

/**
 * İsteğe bağlı (en az 0) seçim menüsünün değerleri. Hiçbir şey seçilmeden gönderilirse Discord alanı ya da `values`'ı
 * göndermeyebilir; discord.js o zaman `getStringSelectValues` içinde hata fırlatır ya da `undefined` döner. İkisi de "seçim yok".
 */
export function optionalSelectValues(fields: ModalSubmitFields, customId: string): readonly string[] {
  if (!fields.fields.has(customId)) return [];
  return fields.getStringSelectValues(customId) ?? [];
}

async function handlePlayerForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  // Takma ad ayarlama ağ işlemi; 3 sn sınırı için önce "bekle".
  await interaction.deferReply(EPHEMERAL);
  const guildId = interaction.guildId;
  const fail = (text: string) => interaction.editReply(msg.error(text, PLAYER_FAILED));

  if (!hasPermission(interaction.member, ctx.db, "oyuncu-duzenle")) {
    log.warn("Yetkisiz oyuncu düzenleme denemesi", { userId: interaction.user.id });
    await interaction.editReply(NO_PERMISSION);
    return;
  }

  const target = interaction.fields.getSelectedUsers(YETKILI_FIELDS.player)?.first();
  if (!target) return void (await fail("Oyuncu seçilmedi."));
  const player = findActiveByUser(ctx.db, guildId, target.id);
  if (!player) return void (await fail(`${userMention(target.id)} kişisinin lig kaydı yok.`));
  if (player.status !== "approved") {
    return void (await fail(`${userMention(target.id)} kaydı henüz onay bekliyor; önce yetkili kanalından onaylayın ya da reddedin.`));
  }

  const rawName = optionalText(interaction, YETKILI_FIELDS.name);
  const rawId = optionalText(interaction, YETKILI_FIELDS.id);
  const newPosition = parsePosition(optionalSelectValues(interaction.fields, YETKILI_FIELDS.position)[0]);
  if (!rawName && !rawId && !newPosition) return void (await fail("Yeni isim, yeni ID ya da mevkiden en az birini gir."));

  let newName = player.gameName;
  if (rawName) {
    const v = validateGameName(rawName);
    if (!v.ok) return void (await fail(v.error));
    newName = v.value;
  }
  let newId = player.gameId;
  if (rawId) {
    const v = validateGameId(rawId);
    if (!v.ok) return void (await fail(v.error));
    newId = v.value;
  }
  const identityChanged = newName !== player.gameName || newId !== player.gameId;
  const positionChanged = newPosition !== null && newPosition !== player.position;
  if (!identityChanged && !positionChanged) {
    // Bilgi aynı olsa da ID kartına bakılır: onayda gönderilemeyen (kanal ayarsız/izinsiz) ya da silinen kart böyle yeniden gönderilir.
    const w = await upsertIdCard(interaction.guild, ctx, getGuildSettings(ctx.db, guildId), player);
    const same = `Kayıtlı bilgi zaten **${player.gameName}${player.gameId}** · ${positionLabel(player.position)}.`;
    await interaction.editReply({
      embeds: [withWarnings(ui.info("Değişiklik yok", w ? same : `${same}\nID kartı kontrol edildi (eksikse yeniden gönderildi).`), w ? [w] : [])],
    });
    return;
  }
  // Ön kontrol: anlaşılır mesaj için. Asıl kilit veritabanı indeksinde.
  if (newId !== player.gameId) {
    const other = findActiveByGameId(ctx.db, guildId, newId);
    if (other && other.id !== player.id) {
      return void (await fail(`**${newId}** ID'si başka bir kayıtta kullanılıyor: ${userMention(other.discordUserId)}.`));
    }
  }

  try {
    if (identityChanged && !updateIdentity(ctx.db, player.id, newName, newId)) {
      return void (await fail("Kayıt artık onaylı değil (durumu az önce değişmiş olabilir)."));
    }
    if (positionChanged && !updatePosition(ctx.db, player.id, newPosition!)) {
      return void (await fail("Kayıt artık onaylı değil (durumu az önce değişmiş olabilir)."));
    }
  } catch (err) {
    if (err instanceof DuplicateRegistrationError) return void (await fail(`**${newId}** ID'si başka bir kayıtta kullanılıyor.`));
    throw err;
  }

  const before = `${player.gameName}${player.gameId} · ${positionLabel(player.position)}`;
  const after = `${newName}${newId} · ${positionLabel(positionChanged ? newPosition : player.position)}`;
  const warnings: string[] = [];

  // Takma ad oyun ismidir; yalnızca isim değiştiyse dokunulur.
  if (newName !== player.gameName) {
    const member = await interaction.guild.members.fetch(target.id).catch(() => null);
    if (!member) warnings.push("Oyuncu sunucuda bulunamadı; takma ad güncellenemedi.");
    else {
      const w = await setMemberNickname(member, newName, `İsim güncelleme (yetkili: ${interaction.user.tag})`);
      if (w) warnings.push(w);
    }
  }

  // ID kanalındaki kart güncel kalsın.
  const updated = findById(ctx.db, player.id) ?? player;
  const idCardWarning = await upsertIdCard(interaction.guild, ctx, getGuildSettings(ctx.db, guildId), updated);
  if (idCardWarning) warnings.push(idCardWarning);

  log.info("Oyuncu isim/ID/mevki güncellendi", { playerId: player.id, before, after, by: interaction.user.id, warnings });
  const done = ui
    .success("Oyuncu güncellendi", `${userMention(target.id)}`)
    .addFields(
      { name: "Önce", value: before, inline: true },
      { name: "Sonra", value: after, inline: true },
    );
  await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Oyuncu isim/ID güncellendi",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Oyuncu:** ${userMention(target.id)}`, `**Önce:** ${before}`, `**Sonra:** ${after}`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Takım kadrosu düzenleme

const TEAM_FAILED = "Kadro düzenlenemedi";

/** Düzenlenebilir takım: bu sunucuda ve reddedilmemiş (bekleyen ya da onaylı). */
function loadEditableTeam(ctx: AppContext, guildId: string, appId: number): TeamApplication | null {
  const app = findApplicationById(ctx.db, appId);
  if (!app || app.guildId !== guildId || app.status === "rejected") return null;
  return app;
}

async function handleTeamButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    log.warn("Yetkisiz kadro düzenleme denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) {
    await interaction.reply({ ...msg.error("Henüz sezon yok; önce `/basvuru ac sezon:<numara>`.", TEAM_FAILED), ...EPHEMERAL });
    return;
  }
  const teams = listApplications(ctx.db, season.id)
    .filter((a) => a.status !== "rejected")
    .map((a) => ({ id: a.id, name: a.name, status: a.status, size: getRoster(ctx.db, a.id).length }));
  if (teams.length === 0) {
    await interaction.reply({ ...msg.info("Düzenlenecek takım yok", `Sezon ${season.number} için bekleyen veya onaylı takım başvurusu yok.`), ...EPHEMERAL });
    return;
  }
  await interaction.reply({ ...buildTeamPicker(season.number, teams), ...EPHEMERAL });
}

async function handleTeamSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  const app = loadEditableTeam(ctx, interaction.guildId, Number.parseInt(interaction.values[0] ?? "", 10));
  if (!app) {
    await interaction.reply({ ...msg.error("Takım bulunamadı ya da artık düzenlenemiyor (reddedilmiş).", TEAM_FAILED), ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildRosterModal(app.id, app.name, getRoster(ctx.db, app.id)));
}

async function handleTeamForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  // Onaylı takımda rol ekleme/çıkarma ağ işlemi; önce "bekle".
  await interaction.deferReply(EPHEMERAL);
  const guildId = interaction.guildId;
  const fail = (text: string) => interaction.editReply(msg.error(text, TEAM_FAILED));

  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    log.warn("Yetkisiz kadro düzenleme denemesi", { userId: interaction.user.id });
    await interaction.editReply(NO_PERMISSION);
    return;
  }
  const app = loadEditableTeam(ctx, guildId, appId);
  if (!app) return void (await fail("Takım bulunamadı ya da artık düzenlenemiyor (reddedilmiş)."));

  // Yetkili kaptan olmak zorunda değil: gönderen kuralı verilmez.
  const shape = validateRosterSelection({
    c1: interaction.fields.getSelectedUsers(YETKILI_FIELDS.c1)?.first()?.id,
    c2: interaction.fields.getSelectedUsers(YETKILI_FIELDS.c2)?.first()?.id,
    players: [...(interaction.fields.getSelectedUsers(YETKILI_FIELDS.players)?.keys() ?? [])],
  });
  if (!shape.ok) return void (await fail(shape.errors.map((e) => `• ${e}`).join("\n")));

  const resolved = resolveRoster(ctx.db, guildId, app.seasonId, shape.value, app.id);
  if (!resolved.ok) return void (await fail(resolved.errors.map((e) => `• ${e}`).join("\n")));

  const before = getRoster(ctx.db, app.id);
  const diff = rosterDiff(before, resolved.value);
  if (!diff.changed) {
    await interaction.editReply(msg.info("Değişiklik yok", `**${app.name}** kadrosu zaten böyle.\n${rosterLines(before)}`));
    return;
  }

  try {
    if (!replaceRoster(ctx.db, app.id, resolved.value)) return void (await fail("Takım artık düzenlenemiyor (durumu değişmiş)."));
  } catch (err) {
    if (err instanceof PlayerAlreadyInTeamError) {
      const who = resolved.value.find((m) => m.playerId === err.playerId);
      return void (await fail(
        who ? `${userMention(who.discordUserId)} az önce başka bir takıma eklendi; tekrar dene.` : "Kadrodaki bir oyuncu az önce başka bir takıma eklendi; tekrar dene.",
      ));
    }
    throw err;
  }
  const after = getRoster(ctx.db, app.id);

  // Onaylı takımda roller: takım rolü girene verilir/çıkandan alınır; kaptan rolü kaptanlığa göre. Sorunlar uyarı; kadro geri alınmaz.
  const warnings: string[] = [];
  if (app.status === "approved") {
    const { captainRoleId } = getGuildSettings(ctx.db, guildId);
    warnings.push(
      ...(await applyRoleChanges(
        interaction.guild,
        roleChangesForDiff(diff, app.roleId, captainRoleId),
        `Kadro düzenleme #${app.id} (yetkili: ${interaction.user.tag})`,
      )),
    );
  }

  const changes = [
    ...diff.added.map((m) => `➕ ${userMention(m.discordUserId)} (${m.role === "player" ? "oyuncu" : m.role.toUpperCase()})`),
    ...diff.removed.map((m) => `➖ ${userMention(m.discordUserId)}`),
    ...diff.roleChanged.map(({ member, from }) => `🔁 ${userMention(member.discordUserId)}: ${from.toUpperCase()} → ${member.role.toUpperCase()}`),
  ];

  log.info("Takım kadrosu düzenlendi", {
    appId: app.id,
    by: interaction.user.id,
    added: diff.added.map((m) => m.playerId),
    removed: diff.removed.map((m) => m.playerId),
    roleChanged: diff.roleChanged.map((c) => c.member.playerId),
    warnings,
  });
  const done = ui
    .success("Kadro güncellendi", `**${app.name}** (${app.status === "approved" ? "onaylı" : "bekleyen"})`)
    .addFields({ name: "Değişiklik", value: changes.join("\n").slice(0, 1024) }, { name: "Yeni kadro", value: rosterLines(after).slice(0, 1024) });
  await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Takım kadrosu düzenlendi",
    actorId: interaction.user.id,
    kind: "success",
    lines: [
      `**Takım:** ${app.name} (#${app.id}, ${app.status === "approved" ? "onaylı" : "bekleyen"})`,
      `**Değişiklik:**\n${changes.join("\n")}`,
      `**Önce:**\n${rosterLines(before)}`,
      `**Sonra:**\n${rosterLines(after)}`,
      ...warnings.map((w) => `⚠️ ${w}`),
    ],
  });
}

// ---------------------------------------------------------------- Takım adı / logo (yetkili)

async function removeFile(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (err) {
    log.warn("Dosya silinemedi", { err, path });
  }
}

async function handleTeamIdentityButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    log.warn("Yetkisiz takım adı/logo denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) {
    await interaction.reply({ ...msg.error("Henüz sezon yok; önce `/basvuru ac sezon:<numara>`.", TEAM_FAILED), ...EPHEMERAL });
    return;
  }
  const teams = listApplications(ctx.db, season.id)
    .filter((a) => a.status !== "rejected")
    .map((a) => ({ id: a.id, name: a.name, status: a.status, size: getRoster(ctx.db, a.id).length }));
  if (teams.length === 0) {
    await interaction.reply({ ...msg.info("Düzenlenecek takım yok", `Sezon ${season.number} için bekleyen veya onaylı takım yok.`), ...EPHEMERAL });
    return;
  }
  await interaction.reply({ ...buildTeamPicker(season.number, teams, "identity"), ...EPHEMERAL });
}

async function handleTeamIdentitySelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  const app = loadEditableTeam(ctx, interaction.guildId, Number.parseInt(interaction.values[0] ?? "", 10));
  if (!app) {
    await interaction.reply({ ...msg.error("Takım bulunamadı ya da artık düzenlenemiyor (reddedilmiş).", TEAM_FAILED), ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildTeamIdentityModal(app));
}

/** Yetkili kanalındaki başvuru kartını yeni ad/logo ile günceller (butonlara dokunmaz). */
async function refreshTeamStaffCard(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, app: TeamApplication, logoChanged: boolean): Promise<void> {
  const { staffChannelId } = getGuildSettings(ctx.db, interaction.guildId);
  if (!staffChannelId || !app.staffMessageId) return;
  try {
    const channel = await interaction.guild.channels.fetch(staffChannelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(app.staffMessageId);
    const decision: TeamDecisionInfo | undefined =
      app.status === "approved" ? { status: "approved", decidedBy: app.decidedBy ?? interaction.user.id, ...(app.roleId ? { roleId: app.roleId } : {}) } : undefined;
    const embed = buildTeamStaffEmbed(app, getRoster(ctx.db, app.id), decision);
    const logo = logoChanged ? logoFile(ctx, app) : null;
    await message.edit(logo ? { embeds: [embed], files: [logo.file], attachments: [] } : { embeds: [embed] });
  } catch (err) {
    log.warn("Takım yetkili kartı güncellenemedi", { err, appId: app.id });
  }
}

/**
 * Onaylı ama rolü olmayan takım (onayda rol oluşturulamadı ya da onay yarıda kaldı): rol oluşturulur, kadroya takım rolü,
 * kaptanlara kaptan rolü verilir (zaten varsa değişmez). Sorunlar `warnings`e eklenir; oluşan rolün ID'si döner.
 */
async function retryTeamRole(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, app: TeamApplication, warnings: string[]): Promise<string | null> {
  const reason = `Takım rolü yeniden denendi #${app.id} (yetkili: ${interaction.user.tag})`;
  const created = await ensureTeamRole(interaction.guild, ctx, app, reason);
  warnings.push(...created.warnings);
  if (!created.roleId) return null;
  const { captainRoleId } = getGuildSettings(ctx.db, interaction.guildId);
  warnings.push(...(await applyRoleChanges(interaction.guild, roleChangesForApproval(getRoster(ctx.db, app.id), created.roleId, captainRoleId), reason)));
  log.info("Takım rolü yeniden denenip oluşturuldu", { appId: app.id, roleId: created.roleId, by: interaction.user.id });
  return created.roleId;
}

async function handleTeamIdentityForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  // Logo indirme + rol/emoji/duyuru ağ işlemleri; önce "bekle".
  await interaction.deferReply(EPHEMERAL);
  const fail = (text: string) => interaction.editReply(msg.error(text, "Takım güncellenemedi"));
  if (!hasPermission(interaction.member, ctx.db, "takim-duzenle")) {
    log.warn("Yetkisiz takım adı/logo denemesi", { userId: interaction.user.id });
    await interaction.editReply(NO_PERMISSION);
    return;
  }
  const app = loadEditableTeam(ctx, interaction.guildId, appId);
  if (!app) return void (await fail("Takım bulunamadı ya da artık düzenlenemiyor (reddedilmiş)."));

  const name = validateTeamName(interaction.fields.getTextInputValue(YETKILI_FIELDS.teamName));
  if (!name.ok) return void (await fail(name.error));
  // Alan hiç gelmediyse (dosya alanını göstermeyen eski Discord uygulaması) "yeni logo yok" sayılır.
  let logoAttachment = null;
  try {
    logoAttachment = interaction.fields.getUploadedFiles(YETKILI_FIELDS.teamLogo)?.first() ?? null;
  } catch {
    logoAttachment = null;
  }
  if (logoAttachment) {
    const image = validateLogo(logoAttachment.contentType, logoAttachment.size);
    if (!image.ok) return void (await fail(image.error));
  }
  const nameChanged = name.value !== app.name;
  // Onayda takım rolü oluşturulamadıysa (izin / ağ hatası, yarıda kalan onay) bu form rolü yeniden dener; ad/logo değişmese de.
  const warnings: string[] = [];
  if (!nameChanged && !logoAttachment) {
    if (app.status !== "approved" || app.roleId) {
      await interaction.editReply(msg.info("Değişiklik yok", `**${app.name}** adı aynı; yeni logo yüklenmedi.`));
      return;
    }
    const createdRoleId = await retryTeamRole(interaction, ctx, app, warnings);
    if (createdRoleId) await refreshTeamStaffCard(interaction, ctx, findApplicationById(ctx.db, app.id)!, false);
    const done = createdRoleId
      ? ui.success("Takım rolü oluşturuldu", `**${app.name}** — ${roleMention(createdRoleId)} kadroya verildi. Ad ve logo değişmedi.`)
      : ui.warning("Takım rolü oluşturulamadı", `**${app.name}** — ad ve logo değişmedi.`);
    await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
    await audit(ctx, interaction.guild, {
      action: createdRoleId ? "Takım rolü oluşturuldu" : "Takım rolü oluşturulamadı",
      actorId: interaction.user.id,
      kind: createdRoleId ? "success" : "warning",
      lines: [`**Takım:** ${app.name} (#${app.id})${createdRoleId ? ` — rol ${roleMention(createdRoleId)}` : ""}`, ...warnings.map((w) => `⚠️ ${w}`)],
    });
    return;
  }

  let newLogo: { relativePath: string; absolutePath: string } | null = null;
  if (logoAttachment) {
    const fileName = `${app.seasonId}-yetkili-${app.id}-${Date.now()}.${imageExtension(logoAttachment.contentType!)}`;
    try {
      newLogo = await saveUploadFromUrl(ctx.config.dataDir, "teams", fileName, logoAttachment.url, LOGO_MAX_BYTES);
    } catch (err) {
      if (err instanceof UploadError) return void (await fail(err.message));
      throw err;
    }
  }
  try {
    const ok = updateTeamIdentity(ctx.db, app.id, { name: name.value, nameKey: teamNameKey(name.value), ...(newLogo ? { logoPath: newLogo.relativePath } : {}) });
    if (!ok) {
      if (newLogo) await removeFile(newLogo.absolutePath);
      return void (await fail("Takım artık düzenlenemiyor (durumu değişmiş)."));
    }
  } catch (err) {
    if (newLogo) await removeFile(newLogo.absolutePath);
    if (err instanceof TeamNameTakenError) return void (await fail(`**${name.value}** adı bu sezonda başka bir takım tarafından kullanılıyor.`));
    throw err;
  }
  if (newLogo && newLogo.relativePath !== app.logoPath) await removeFile(uploadAbsolutePath(ctx.config.dataDir, app.logoPath));
  let fresh = findApplicationById(ctx.db, app.id)!;
  // Eksik takım rolü yeni ad/logoyla oluşturulur; o zaman aşağıdaki rol adı/ikonu güncellemesi gerekmez.
  const createdRoleId = fresh.status === "approved" && !fresh.roleId ? await retryTeamRole(interaction, ctx, fresh, warnings) : null;
  if (createdRoleId) fresh = findApplicationById(ctx.db, app.id)!;

  // Onaylı takım: rol adı/ikonu, eski emoji (logo değiştiyse; yenisi ilk sonuç mesajında oluşur) ve duyuru. Sorunlar uyarı; değişiklik geri alınmaz.
  const reason = `Takım adı/logo değişikliği #${app.id} (yetkili: ${interaction.user.tag})`;
  if (fresh.status === "approved") {
    if (fresh.roleId && !createdRoleId) {
      const role = await interaction.guild.roles.fetch(fresh.roleId).catch(() => null);
      if (!role) warnings.push("Takım rolü bulunamadı; rol adı/ikonu güncellenmedi.");
      else {
        if (nameChanged) {
          try {
            await role.setName(fresh.name, reason);
          } catch (err) {
            log.warn("Takım rolünün adı değiştirilemedi", { err, appId: app.id });
            warnings.push("Takım rolünün adı değiştirilemedi (Rolleri Yönet izni / rol sırası).");
          }
        }
        if (newLogo) {
          if (!interaction.guild.features.includes(GuildFeature.RoleIcons)) warnings.push("Sunucu rol ikonlarını desteklemiyor (Boost seviye 2 gerekir); rol ikonu güncellenmedi.");
          else {
            try {
              await role.setIcon(uploadAbsolutePath(ctx.config.dataDir, fresh.logoPath), reason);
            } catch (err) {
              log.warn("Takım rolü ikonu güncellenemedi", { err, appId: app.id });
              warnings.push("Yeni logo rol ikonu olarak eklenemedi (dosya biçimi/boyutu).");
            }
          }
        }
      }
    }
    if (newLogo && fresh.emojiId) {
      await interaction.guild.emojis.delete(fresh.emojiId, reason).catch((err: unknown) => log.warn("Eski takım emojisi silinemedi", { err, appId: app.id }));
      setTeamEmojiId(ctx.db, fresh.id, null);
    }
    const captains = getRoster(ctx.db, fresh.id).filter((m) => m.role !== "player").map((m) => m.discordUserId);
    const league = findLeagueForTeam(ctx.db, fresh.seasonId, fresh.id);
    const w = league
      ? await postAnnouncement(
          ctx,
          interaction.guild,
          league,
          await teamRenamedPayload(ctx, league.name, getSeasonById(ctx.db, fresh.seasonId)?.number ?? null, app.name, fresh, { name: fresh.name, roleId: fresh.roleId, captainIds: captains }, { name: nameChanged, logo: Boolean(newLogo) }),
        )
      : "Takım bu sezon bir ligde değil; duyuru atılmadı.";
    if (w) warnings.push(w);
  }
  await refreshTeamStaffCard(interaction, ctx, fresh, Boolean(newLogo));

  log.info("Takım adı/logo güncellendi", { appId: app.id, by: interaction.user.id, from: app.name, to: fresh.name, logoChanged: Boolean(newLogo), warnings });
  const changes = [
    ...(nameChanged ? [`🏷️ Ad: **${app.name}** → **${fresh.name}**`] : []),
    ...(newLogo ? ["🖼️ Logo yenilendi"] : []),
    ...(createdRoleId ? [`🎭 Takım rolü oluşturuldu: ${roleMention(createdRoleId)} (kadroya verildi)`] : []),
  ].join("\n");
  const done = ui.success("Takım güncellendi", `**${fresh.name}** (${fresh.status === "approved" ? "onaylı" : "bekleyen"})\n${changes}`);
  await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Takım adı/logo değiştirildi",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Takım:** #${app.id} (${fresh.status === "approved" ? "onaylı" : "bekleyen"})`, changes, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Kural kartı (ana yönetici)

async function handleRulesCard(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) {
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }
  await interaction.deferReply(EPHEMERAL);
  const warning = await upsertRulesCard(ctx, interaction.guild);
  if (warning) return void (await interaction.editReply(msg.error(warning, "Kural kartı atılamadı")));
  log.info("Kural kartı yenilendi", { by: interaction.user.id });
  await interaction.editReply(msg.success("Kural kartı güncel", "Kurallar kanalındaki sabit kart atıldı/yenilendi."));
  await audit(ctx, interaction.guild, { action: "Kural kartı yenilendi", actorId: interaction.user.id });
}

// ---------------------------------------------------------------- Kanal ayarları (ana yönetici)

async function handleChannelsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) {
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }
  await interaction.reply({ ...buildChannelGroupChooser(), ...EPHEMERAL });
}

async function handleChannelsGroup(interaction: ButtonInteraction<"cached">, ctx: AppContext, group: ChannelGroup): Promise<void> {
  if (!isMainAdmin(interaction.member, ctx.db)) {
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildChannelsModal(getGuildSettings(ctx.db, interaction.guildId), group));
}

async function handleChannelsForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, group: ChannelGroup): Promise<void> {
  const guildId = interaction.guildId;
  if (!isMainAdmin(interaction.member, ctx.db)) {
    await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
    return;
  }

  const before = getGuildSettings(ctx.db, guildId);
  const me = interaction.guild.members.me;
  const lines: string[] = [];
  const changed: string[] = [];
  const warnings: string[] = [];
  for (const s of channelSettingsOf(group)) {
    const channel = interaction.fields.getSelectedChannels(s.key, false, [ChannelType.GuildText])?.first();
    if (!channel) continue;
    if (channel.id !== before[s.key]) {
      setGuildSetting(ctx.db, guildId, s.key, channel.id);
      changed.push(`**${s.label}:** ${channelMention(channel.id)}`);
    }
    lines.push(`**${s.label}:** ${channelMention(channel.id)}`);
    const missing = me ? s.needs.filter((p) => !channel.permissionsFor(me).has(p)) : [];
    if (missing.length > 0) warnings.push(`${s.label} (${channelMention(channel.id)}): botun görme/yazma/dosya izni eksik görünüyor; kanal izinlerini kontrol edin.`);
  }

  if (changed.length === 0) {
    await interaction.reply({ ...msg.info("Değişiklik yok", lines.join("\n")), ...EPHEMERAL });
    return;
  }
  log.info("Kanallar ayarlandı", { guildId, changed: changed.length, by: interaction.user.id });
  const done = ui.success("Kanallar ayarlandı", lines.join("\n"));
  await interaction.reply({ embeds: [withWarnings(done, warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Kanallar ayarlandı",
    actorId: interaction.user.id,
    lines: [...changed, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}
