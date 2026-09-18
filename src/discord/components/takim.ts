// Takım başvurusu akışı: başvur / düzenle → (kapanışta) yetkili onay-red → takım rolü.
// customId'ler: takim:apply | takim:edit | takim:form | takim:editform:<id>
//               takim:approve:<id> | takim:reject:<id> | takim:rejectform:<id>

import {
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  userMention,
  type ButtonInteraction,
  type Message,
  type ModalSubmitInteraction,
} from "discord.js";
import { unlink } from "node:fs/promises";
import { findActiveByUser, findApprovedByUsers, type Player } from "../../db/players.ts";
import { getCurrentSeason, type Season } from "../../db/seasons.ts";
import { getGuildSettings, type GuildSettings } from "../../db/settings.ts";
import {
  PlayerAlreadyInTeamError,
  TeamNameTakenError,
  approveApplication,
  createApplication,
  findActiveByPlayer,
  findApplicationById,
  getRoster,
  rejectApplication,
  setTeamRoleId,
  updateApplication,
  type RosterEntry,
  type RosterInput,
  type TeamApplication,
} from "../../db/teams.ts";
import { IMAGE_MAX_BYTES, imageExtension, validateImage } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import {
  TAKIM_FIELDS,
  TAKIM_IDS,
  buildTeamStaffEmbed,
  rosterLines,
  type TeamDecisionInfo,
} from "../../takim/staffMessage.ts";
import {
  PLAYERS_MAX,
  PLAYERS_MIN,
  TEAM_NAME_MAX,
  TEAM_NAME_MIN,
  teamNameKey,
  validateRosterSelection,
  validateTeamName,
  type RosterShape,
} from "../../takim/validation.ts";
import { isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";

export { TAKIM_IDS };

const EPHEMERAL = { flags: MessageFlags.Ephemeral } as const;
const CLOSED = "Takım başvuruları şu an kapalı.";
const NOT_REGISTERED = "Takım başvurusu için önce lige kayıt olmalısın (kayıt kanalındaki butonu kullan).";
const NO_PERMISSION = "Bu işlem için yetkin yok.";

export const takimHandler: ComponentHandler = {
  prefix: "takim",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    const appId = arg ? Number.parseInt(arg, 10) : Number.NaN;

    if (action === "apply" && interaction.isButton()) return handleApply(interaction, ctx);
    if (action === "edit" && interaction.isButton()) return handleEditButton(interaction, ctx);
    if (action === "form" && interaction.isModalSubmit()) return handleForm(interaction, ctx, null);
    if (action === "editform" && interaction.isModalSubmit() && Number.isInteger(appId)) {
      return handleForm(interaction, ctx, appId);
    }
    if (action === "approve" && interaction.isButton() && Number.isInteger(appId)) {
      return handleApprove(interaction, ctx, appId);
    }
    if (action === "reject" && interaction.isButton() && Number.isInteger(appId)) {
      return handleRejectButton(interaction, ctx, appId);
    }
    if (action === "rejectform" && interaction.isModalSubmit() && Number.isInteger(appId)) {
      return handleRejectForm(interaction, ctx, appId);
    }

    log.warn("Geçersiz takım customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ content: "Bu buton geçerli değil.", ...EPHEMERAL });
  },
};

// ---------------------------------------------------------------- Ortak ön kontroller

interface Gate {
  readonly season: Season;
  readonly me: Player;
}

/** Başvuru açık mı ve kişi onaylı kayıtlı mı? Değilse kullanıcıya mesaj döner. */
function gate(ctx: AppContext, guildId: string, userId: string): { ok: true; value: Gate } | { ok: false; error: string } {
  const season = getCurrentSeason(ctx.db, guildId);
  if (!season || !season.applicationsOpen) return { ok: false, error: CLOSED };
  const me = findActiveByUser(ctx.db, guildId, userId);
  if (!me || me.status !== "approved") return { ok: false, error: NOT_REGISTERED };
  return { ok: true, value: { season, me } };
}

function describeExisting(found: NonNullable<ReturnType<typeof findActiveByPlayer>>): string {
  const { application, role } = found;
  if (application.status === "approved") return `**${application.name}** takımındasın (onaylı).`;
  if (role === "player") {
    return `**${application.name}** takımının başvurusunda oyuncu olarak görünüyorsun. Değişiklik için o takımın kaptanıyla konuş.`;
  }
  return `Zaten bir başvurun var: **${application.name}**. Değiştirmek için **Başvurumu Düzenle** butonunu kullan.`;
}

// ---------------------------------------------------------------- Başvur / Düzenle

async function handleApply(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const g = gate(ctx, interaction.guildId, interaction.user.id);
  if (!g.ok) return void (await interaction.reply({ content: g.error, ...EPHEMERAL }));

  const existing = findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id);
  if (existing) return void (await interaction.reply({ content: describeExisting(existing), ...EPHEMERAL }));

  await interaction.showModal(buildTeamModal(TAKIM_IDS.form, `Sezon ${g.value.season.number} Takım Başvurusu`, {
    c1: [interaction.user.id],
  }));
}

async function handleEditButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const g = gate(ctx, interaction.guildId, interaction.user.id);
  if (!g.ok) return void (await interaction.reply({ content: g.error, ...EPHEMERAL }));

  const existing = findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id);
  if (!existing) {
    return void (await interaction.reply({ content: "Henüz bir başvurun yok. Önce **Takım Başvurusu Yap**.", ...EPHEMERAL }));
  }
  if (existing.role === "player" || existing.application.status !== "pending") {
    return void (await interaction.reply({ content: describeExisting(existing), ...EPHEMERAL }));
  }

  const roster = getRoster(ctx.db, existing.application.id);
  await interaction.showModal(
    buildTeamModal(TAKIM_IDS.editForm(existing.application.id), `Başvuruyu Düzenle — ${existing.application.name}`.slice(0, 45), {
      name: existing.application.name,
      c1: roster.filter((m) => m.role === "c1").map((m) => m.discordUserId),
      c2: roster.filter((m) => m.role === "c2").map((m) => m.discordUserId),
      players: roster.filter((m) => m.role === "player").map((m) => m.discordUserId),
      logoOptional: true,
    }),
  );
}

export interface ModalDefaults {
  readonly name?: string;
  readonly c1?: readonly string[];
  readonly c2?: readonly string[];
  readonly players?: readonly string[];
  readonly logoOptional?: boolean;
}

/** Tek form, 5 alan (Discord sınırı): ad, logo, C1, C2, oyuncular. Düzenlemede mevcut değerler dolu gelir. */
export function buildTeamModal(customId: string, title: string, d: ModalDefaults): ModalBuilder {
  const nameInput = new TextInputBuilder()
    .setCustomId(TAKIM_FIELDS.name)
    .setStyle(TextInputStyle.Short)
    .setMinLength(TEAM_NAME_MIN)
    .setMaxLength(TEAM_NAME_MAX)
    .setRequired(true);
  if (d.name) nameInput.setValue(d.name);

  const c1 = new UserSelectMenuBuilder().setCustomId(TAKIM_FIELDS.c1).setMinValues(1).setMaxValues(1);
  if (d.c1?.length) c1.setDefaultUsers(...d.c1);
  const c2 = new UserSelectMenuBuilder().setCustomId(TAKIM_FIELDS.c2).setMinValues(1).setMaxValues(1);
  if (d.c2?.length) c2.setDefaultUsers(...d.c2);
  const players = new UserSelectMenuBuilder()
    .setCustomId(TAKIM_FIELDS.players)
    .setMinValues(PLAYERS_MIN)
    .setMaxValues(PLAYERS_MAX);
  if (d.players?.length) players.setDefaultUsers(...d.players);

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addLabelComponents(
      new LabelBuilder().setLabel("Takım adı").setTextInputComponent(nameInput),
      new LabelBuilder()
        .setLabel("Takım logosu")
        .setDescription(d.logoOptional ? "Boş bırakırsan mevcut logo kalır. PNG/JPG, en fazla 8 MB." : "PNG/JPG, en fazla 8 MB.")
        .setFileUploadComponent(
          new FileUploadBuilder()
            .setCustomId(TAKIM_FIELDS.logo)
            .setMinValues(d.logoOptional ? 0 : 1)
            .setMaxValues(1)
            .setRequired(!d.logoOptional),
        ),
      new LabelBuilder().setLabel("C1 Kaptan").setDescription("Başvuruyu gönderen C1 veya C2 olmalı.").setUserSelectMenuComponent(c1),
      new LabelBuilder().setLabel("C2 Kaptan").setUserSelectMenuComponent(c2),
      new LabelBuilder()
        .setLabel("Oyuncular")
        .setDescription(`Kaptanlar hariç ${PLAYERS_MIN}-${PLAYERS_MAX} oyuncu. Herkes lige kayıtlı olmalı.`)
        .setUserSelectMenuComponent(players),
    );
}

/** Hem yeni başvuru (editAppId=null) hem düzenleme aynı doğrulamadan geçer. */
async function handleForm(
  interaction: ModalSubmitInteraction<"cached">,
  ctx: AppContext,
  editAppId: number | null,
): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const guildId = interaction.guildId;
  const userId = interaction.user.id;

  const g = gate(ctx, guildId, userId);
  if (!g.ok) return void (await interaction.editReply(g.error));
  const { season, me } = g.value;

  // Düzenleme: başvuru bekliyor olmalı ve kişi C1/C2 olmalı.
  let editing: TeamApplication | null = null;
  if (editAppId !== null) {
    editing = findApplicationById(ctx.db, editAppId);
    const mine = findActiveByPlayer(ctx.db, season.id, me.id);
    if (!editing || editing.status !== "pending" || mine?.application.id !== editing.id || mine.role === "player") {
      return void (await interaction.editReply("Bu başvuruyu düzenleyemezsin (bekleyen başvurun yok ya da kaptan değilsin)."));
    }
  }

  const name = validateTeamName(interaction.fields.getTextInputValue(TAKIM_FIELDS.name));
  if (!name.ok) return void (await interaction.editReply(name.error));

  const roster = validateRosterSelection({
    submitterId: userId,
    c1: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c1)?.first()?.id,
    c2: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c2)?.first()?.id,
    players: [...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.players)?.keys() ?? [])],
  });
  if (!roster.ok) return void (await interaction.editReply(roster.errors.map((e) => `• ${e}`).join("\n")));

  const logoAttachment = interaction.fields.getUploadedFiles(TAKIM_FIELDS.logo)?.first() ?? null;
  if (!logoAttachment && !editing) return void (await interaction.editReply("Takım logosu yüklenmemiş."));
  if (logoAttachment) {
    const image = validateImage(logoAttachment.contentType, logoAttachment.size);
    if (!image.ok) return void (await interaction.editReply(image.error));
  }

  const resolved = resolveRoster(ctx, guildId, season, roster.value, editing?.id ?? null);
  if (!resolved.ok) return void (await interaction.editReply(resolved.errors.map((e) => `• ${e}`).join("\n")));

  let newLogo: { relativePath: string; absolutePath: string } | null = null;
  if (logoAttachment) {
    const fileName = `${season.id}-${userId}-${Date.now()}.${imageExtension(logoAttachment.contentType!)}`;
    try {
      newLogo = await saveUploadFromUrl(ctx.config.dataDir, "teams", fileName, logoAttachment.url, IMAGE_MAX_BYTES);
    } catch (err) {
      if (err instanceof UploadError) return void (await interaction.editReply(err.message));
      throw err;
    }
  }

  const nameKey = teamNameKey(name.value);
  try {
    if (editing) {
      const ok = updateApplication(ctx.db, editing.id, {
        name: name.value,
        nameKey,
        ...(newLogo ? { logoPath: newLogo.relativePath } : {}),
        roster: resolved.value,
      });
      if (!ok) {
        if (newLogo) await removeFile(newLogo.absolutePath);
        return void (await interaction.editReply("Başvuru artık düzenlenemiyor (durumu değişmiş)."));
      }
      if (newLogo) await removeFile(uploadAbsolutePath(ctx.config.dataDir, editing.logoPath));
      log.info("Takım başvurusu düzenlendi", { appId: editing.id, by: userId, season: season.number });
      await interaction.editReply(`Başvurun güncellendi ✅ **${name.value}**\n${rosterLines(getRoster(ctx.db, editing.id))}`);
    } else {
      const app = createApplication(ctx.db, {
        seasonId: season.id,
        guildId,
        name: name.value,
        nameKey,
        logoPath: newLogo!.relativePath,
        submittedBy: userId,
        roster: resolved.value,
      });
      log.info("Takım başvurusu alındı", { appId: app.id, by: userId, season: season.number, name: app.name });
      await interaction.editReply(
        `Başvurun alındı ✅ **${app.name}**\n${rosterLines(getRoster(ctx.db, app.id))}\n\nBaşvurular kapanana kadar **Başvurumu Düzenle** ile değiştirebilirsin.`,
      );
    }
  } catch (err) {
    if (newLogo) await removeFile(newLogo.absolutePath);
    if (err instanceof TeamNameTakenError) {
      return void (await interaction.editReply(`**${name.value}** adı bu sezonda başka bir takım tarafından kullanılıyor.`));
    }
    if (err instanceof PlayerAlreadyInTeamError) {
      // Aynı anda başka bir başvuru aynı oyuncuyu aldı.
      const who = resolved.value.find((m) => m.playerId === err.playerId);
      return void (await interaction.editReply(
        who ? `${userMention(who.discordUserId)} az önce başka bir takıma eklendi; kadroyu güncelleyip tekrar dene.` : "Kadrodaki bir oyuncu az önce başka bir takıma eklendi; tekrar dene.",
      ));
    }
    throw err;
  }
}

/** Discord kullanıcılarını kayıtlı oyunculara çevirir; kayıtsız ve başka takımdakileri listeler. */
function resolveRoster(
  ctx: AppContext,
  guildId: string,
  season: Season,
  shape: RosterShape,
  ownAppId: number | null,
): { ok: true; value: Array<RosterInput & { discordUserId: string }> } | { ok: false; errors: string[] } {
  const players = findApprovedByUsers(ctx.db, guildId, shape.all);
  const errors: string[] = [];

  const unregistered = shape.all.filter((id) => !players.has(id));
  if (unregistered.length > 0) errors.push(`Lige kayıtlı değil: ${unregistered.map(userMention).join(", ")}`);

  const value: Array<RosterInput & { discordUserId: string }> = [];
  for (const discordUserId of shape.all) {
    const player = players.get(discordUserId);
    if (!player) continue;
    const found = findActiveByPlayer(ctx.db, season.id, player.id);
    if (found && found.application.id !== ownAppId) {
      errors.push(`${userMention(discordUserId)} zaten **${found.application.name}** takımında.`);
      continue;
    }
    const role = discordUserId === shape.c1 ? "c1" : discordUserId === shape.c2 ? "c2" : "player";
    value.push({ playerId: player.id, role, discordUserId });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

async function removeFile(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (err) {
    log.warn("Dosya silinemedi", { err, path });
  }
}

// ---------------------------------------------------------------- Yetkili: onay / red

async function loadForDecision(
  interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">,
  ctx: AppContext,
  appId: number,
): Promise<{ app: TeamApplication; settings: GuildSettings } | null> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  const respond = async (content: string) =>
    interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, ...EPHEMERAL });

  if (!isStaff(interaction.member, settings)) {
    await respond(NO_PERMISSION);
    return null;
  }
  const app = findApplicationById(ctx.db, appId);
  if (!app || app.guildId !== interaction.guildId) {
    await respond("Başvuru bulunamadı.");
    return null;
  }
  if (app.status !== "pending") {
    await respond(alreadyDecidedText(app));
    return null;
  }
  return { app, settings };
}

async function handleApprove(interaction: ButtonInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  const loaded = await loadForDecision(interaction, ctx, appId);
  if (!loaded) return;
  const { app } = loaded;

  await interaction.deferUpdate();
  if (!approveApplication(ctx.db, appId, interaction.user.id)) {
    const fresh = findApplicationById(ctx.db, appId);
    await interaction.followUp({ content: fresh ? alreadyDecidedText(fresh) : "Başvuru bulunamadı.", ...EPHEMERAL });
    return;
  }

  const roster = getRoster(ctx.db, appId);
  const { roleId, warnings } = await applyTeamApprovalSideEffects(interaction, ctx, app, roster);
  const decision: TeamDecisionInfo = { status: "approved", decidedBy: interaction.user.id, warnings, ...(roleId ? { roleId } : {}) };
  await updateTeamStaffMessage(interaction.message, { ...app, status: "approved" }, roster, decision);

  log.info("Takım başvurusu onaylandı", { appId, by: interaction.user.id, roleId, warnings });
  await interaction.followUp({
    content: warnings.length === 0 ? `**${app.name}** onaylandı ✅` : `**${app.name}** onaylandı, ancak:\n${warnings.map((w) => `⚠️ ${w}`).join("\n")}`,
    ...EPHEMERAL,
  });
}

/** Takım rolünü oluştur, üyelere ver, kaptanlara DM. Sorunlar uyarı olarak döner; onay geri alınmaz. */
async function applyTeamApprovalSideEffects(
  interaction: ButtonInteraction<"cached">,
  ctx: AppContext,
  app: TeamApplication,
  roster: readonly RosterEntry[],
): Promise<{ roleId: string | null; warnings: string[] }> {
  const warnings: string[] = [];
  let roleId: string | null = null;

  try {
    const role = await interaction.guild.roles.create({
      name: app.name,
      mentionable: true,
      reason: `Takım onayı #${app.id}`,
    });
    roleId = role.id;
    setTeamRoleId(ctx.db, app.id, role.id);
  } catch (err) {
    log.warn("Takım rolü oluşturulamadı", { err, appId: app.id });
    warnings.push("Takım rolü oluşturulamadı. Botun 'Rolleri Yönet' izni var mı kontrol edin.");
  }

  if (roleId) {
    for (const m of roster) {
      const member = await interaction.guild.members.fetch(m.discordUserId).catch(() => null);
      if (!member) {
        warnings.push(`${userMention(m.discordUserId)} sunucuda bulunamadı; rol verilemedi.`);
        continue;
      }
      try {
        await member.roles.add(roleId, `Takım onayı #${app.id}`);
      } catch (err) {
        log.warn("Takım rolü verilemedi", { err, appId: app.id, userId: m.discordUserId });
        warnings.push(`${userMention(m.discordUserId)} kişisine rol verilemedi (rol sırası/izin).`);
      }
    }
  }

  const captains = roster.filter((m) => m.role !== "player").map((m) => m.discordUserId);
  await dmUsers(ctx, captains, `**${app.name}** takım başvurunuz onaylandı ✅ Takım rolü kadroya verildi.`);

  return { roleId, warnings };
}

async function handleRejectButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  const loaded = await loadForDecision(interaction, ctx, appId);
  if (!loaded) return;

  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(TAKIM_IDS.rejectForm(appId))
      .setTitle(`Başvuruyu Reddet #${appId}`)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Red sebebi")
          .setDescription("Kaptanlara DM ile iletilir.")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(TAKIM_FIELDS.reason)
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(3)
              .setMaxLength(300)
              .setRequired(true),
          ),
      ),
  );
}

async function handleRejectForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const loaded = await loadForDecision(interaction, ctx, appId);
  if (!loaded) return;
  const { app, settings } = loaded;

  const reason = interaction.fields.getTextInputValue(TAKIM_FIELDS.reason).trim();
  const roster = getRoster(ctx.db, appId); // red sonrası kadro silinir; önce al
  if (!rejectApplication(ctx.db, appId, interaction.user.id, reason)) {
    const fresh = findApplicationById(ctx.db, appId);
    await interaction.editReply(fresh ? alreadyDecidedText(fresh) : "Başvuru bulunamadı.");
    return;
  }

  const decision: TeamDecisionInfo = { status: "rejected", decidedBy: interaction.user.id, reason };
  const staffMessage = interaction.message ?? (await fetchStaffMessage(interaction, settings, app));
  if (staffMessage) await updateTeamStaffMessage(staffMessage, { ...app, status: "rejected" }, roster, decision);
  else log.warn("Red sonrası takım mesajı güncellenemedi", { appId });

  const captains = roster.filter((m) => m.role !== "player").map((m) => m.discordUserId);
  await dmUsers(ctx, captains, `**${app.name}** takım başvurunuz reddedildi ❌\nSebep: ${reason}`);

  log.info("Takım başvurusu reddedildi", { appId, by: interaction.user.id });
  await interaction.editReply(`**${app.name}** reddedildi ❌ Kaptanlara sebep iletildi (DM'leri açıksa). Oyuncular serbest kaldı.`);
}

// ---------------------------------------------------------------- Yardımcılar

function alreadyDecidedText(app: TeamApplication): string {
  if (app.status === "approved") return `Bu başvuru zaten onaylanmış${app.decidedBy ? ` (${userMention(app.decidedBy)})` : ""}.`;
  if (app.status === "rejected") return `Bu başvuru zaten reddedilmiş${app.decidedBy ? ` (${userMention(app.decidedBy)})` : ""}.`;
  return "Bu başvuru hâlâ beklemede.";
}

async function updateTeamStaffMessage(
  message: Message,
  app: TeamApplication,
  roster: readonly RosterEntry[],
  decision: TeamDecisionInfo,
): Promise<void> {
  try {
    await message.edit({ embeds: [buildTeamStaffEmbed(app, roster, decision)], components: [] });
  } catch (err) {
    log.warn("Takım yetkili mesajı güncellenemedi", { err, appId: app.id, messageId: message.id });
  }
}

async function fetchStaffMessage(
  interaction: ModalSubmitInteraction<"cached">,
  settings: GuildSettings,
  app: TeamApplication,
): Promise<Message | null> {
  if (!settings.staffChannelId || !app.staffMessageId) return null;
  try {
    const channel = await interaction.guild.channels.fetch(settings.staffChannelId);
    if (!channel || !channel.isTextBased()) return null;
    return await channel.messages.fetch(app.staffMessageId);
  } catch {
    return null;
  }
}

async function dmUsers(ctx: AppContext, userIds: readonly string[], text: string): Promise<void> {
  for (const id of userIds) {
    const user = await ctx.client.users.fetch(id).catch(() => null);
    await user?.send(text).catch(() => log.debug("DM gönderilemedi (DM kapalı olabilir)", { userId: id }));
  }
}
