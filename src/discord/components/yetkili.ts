// Yetkili paneli akışları. Bütün cevaplar kişiye özel; asıl kayıt log kanalına düşer (audit).
// customId'ler: yetkili:yetki | yetkili:yetkiform | yetkili:liste | yetkili:oyuncu | yetkili:oyuncuform
//               yetkili:takim | yetkili:takimsec | yetkili:takimform:<id>

import {
  userMention,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, updateIdentity } from "../../db/players.ts";
import { getCurrentSeason } from "../../db/seasons.ts";
import { hasGrant, listGrants, setGrants } from "../../db/staff.ts";
import {
  PlayerAlreadyInTeamError,
  findApplicationById,
  getRoster,
  listApplications,
  replaceRoster,
  type TeamApplication,
} from "../../db/teams.ts";
import { buildNickname, validateGameId, validateGameName } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { resolveRoster, rosterDiff } from "../../takim/roster.ts";
import { rosterLines } from "../../takim/staffMessage.ts";
import { validateRosterSelection } from "../../takim/validation.ts";
import {
  YETKILI_FIELDS,
  YETKILI_IDS,
  buildPermissionModal,
  buildPlayerModal,
  buildRosterModal,
  buildTeamPicker,
} from "../../yetkili/panel.ts";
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
  const selected = (interaction.fields.getStringSelectValues(YETKILI_FIELDS.permissions) ?? []).filter(isPermission);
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
  if (!rawName && !rawId) return void (await fail("Yeni isim veya yeni ID'den en az birini gir."));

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
  if (newName === player.gameName && newId === player.gameId) {
    await interaction.editReply(msg.info("Değişiklik yok", `Kayıtlı bilgi zaten **${player.gameName}${player.gameId}**.`));
    return;
  }
  const nickname = buildNickname(newName, newId);
  if (!nickname.ok) return void (await fail(nickname.error));

  // Ön kontrol: anlaşılır mesaj için. Asıl kilit veritabanı indeksinde.
  if (newId !== player.gameId) {
    const other = findActiveByGameId(ctx.db, guildId, newId);
    if (other && other.id !== player.id) {
      return void (await fail(`**${newId}** ID'si başka bir kayıtta kullanılıyor: ${userMention(other.discordUserId)}.`));
    }
  }

  try {
    if (!updateIdentity(ctx.db, player.id, newName, newId)) {
      return void (await fail("Kayıt artık onaylı değil (durumu az önce değişmiş olabilir)."));
    }
  } catch (err) {
    if (err instanceof DuplicateRegistrationError) return void (await fail(`**${newId}** ID'si başka bir kayıtta kullanılıyor.`));
    throw err;
  }

  const before = `${player.gameName}${player.gameId}`;
  const warnings: string[] = [];
  const member = await interaction.guild.members.fetch(target.id).catch(() => null);
  if (!member) warnings.push("Oyuncu sunucuda bulunamadı; takma ad güncellenemedi.");
  else {
    const w = await setMemberNickname(member, nickname.value, `İsim/ID güncelleme (yetkili: ${interaction.user.tag})`);
    if (w) warnings.push(w);
  }

  log.info("Oyuncu isim/ID güncellendi", { playerId: player.id, before, after: nickname.value, by: interaction.user.id, warnings });
  const done = ui
    .success("Oyuncu güncellendi", `${userMention(target.id)}`)
    .addFields(
      { name: "Önce", value: before, inline: true },
      { name: "Sonra", value: nickname.value, inline: true },
    );
  await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Oyuncu isim/ID güncellendi",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Oyuncu:** ${userMention(target.id)}`, `**Önce:** ${before}`, `**Sonra:** ${nickname.value}`, ...warnings.map((w) => `⚠️ ${w}`)],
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

  // Onaylı takımda rol: çıkanlardan alınır, girenlere verilir. Sorunlar uyarı; kadro değişikliği geri alınmaz.
  const warnings: string[] = [];
  if (app.status === "approved" && app.roleId) {
    for (const { list, verb } of [
      { list: diff.removed, verb: "remove" as const },
      { list: diff.added, verb: "add" as const },
    ]) {
      for (const m of list) {
        const member = await interaction.guild.members.fetch(m.discordUserId).catch(() => null);
        if (!member) {
          warnings.push(`${userMention(m.discordUserId)} sunucuda bulunamadı; takım rolü ${verb === "add" ? "verilemedi" : "alınamadı"}.`);
          continue;
        }
        try {
          await member.roles[verb](app.roleId, `Kadro düzenleme #${app.id} (yetkili: ${interaction.user.tag})`);
        } catch (err) {
          log.warn("Takım rolü güncellenemedi", { err, appId: app.id, userId: m.discordUserId, verb });
          warnings.push(`${userMention(m.discordUserId)} için takım rolü ${verb === "add" ? "verilemedi" : "alınamadı"} (rol sırası/izin).`);
        }
      }
    }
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
