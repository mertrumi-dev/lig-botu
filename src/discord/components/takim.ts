// Takım başvurusu akışı: başvur / düzenle → (kapanışta) yetkili onay-red → takım rolü.
// customId'ler: takim:apply | takim:edit | takim:form | takim:editform:<id>
//               takim:approve:<id> | takim:reject:<id> | takim:rejectform:<id>

import {
  FileUploadBuilder,
  GuildFeature,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  userMention,
  type ButtonInteraction,
  type EmbedBuilder,
  type Message,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { unlink } from "node:fs/promises";
import { findActiveByUser, type Player } from "../../db/players.ts";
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
  type TeamApplication,
} from "../../db/teams.ts";
import { imageExtension } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { isDemoUser } from "../../demo/state.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { applyRoleChanges, roleChangesForApproval } from "../../takim/roles.ts";
import { resolveRoster } from "../../takim/roster.ts";
import {
  TAKIM_FIELDS,
  TAKIM_IDS,
  buildTeamStaffEmbed,
  rosterLines,
  type TeamDecisionInfo,
} from "../../takim/staffMessage.ts";
import {
  LOGO_MAX_BYTES,
  PLAYERS_MAX,
  PLAYERS_MIN,
  TEAM_NAME_MAX,
  TEAM_NAME_MIN,
  teamNameKey,
  validateLogo,
  validateRosterSelection,
  validateTeamName,
} from "../../takim/validation.ts";
import { audit } from "../audit.ts";
import { isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { TAKIM_IDS };

type Payload = { embeds: EmbedBuilder[] };
type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;

const APPLY_FAILED = "Başvuru yapılamadı";
const CLOSED = msg.warning("Takım başvuruları kapalı", "Şu an yeni başvuru veya düzenleme yapılamıyor.");
const NOT_REGISTERED = msg.error("Takım başvurusu için önce lige kayıt olmalısın (kayıt kanalındaki butonu kullan).", APPLY_FAILED);
const REGISTRATION_PENDING = msg.warning(
  "Kaydın onay bekliyor",
  "Kaydın henüz yetkili onayı bekliyor; onaylanınca takım başvurusu yapabilirsin.",
);
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const NOT_FOUND = msg.error("Başvuru bulunamadı.");

/** Duruma göre (ertelenmiş/cevaplanmış ya da değil) kişiye özel cevap verir. */
async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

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
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- Ortak ön kontroller

interface Gate {
  readonly season: Season;
  readonly me: Player;
}

/** Başvuru açık mı ve kişi onaylı kayıtlı mı? Değilse kullanıcıya gösterilecek mesaj döner. */
function gate(ctx: AppContext, guildId: string, userId: string): { ok: true; value: Gate } | { ok: false; error: Payload } {
  const season = getCurrentSeason(ctx.db, guildId);
  if (!season || !season.applicationsOpen) return { ok: false, error: CLOSED };
  const me = findActiveByUser(ctx.db, guildId, userId);
  // Kaydı onay bekleyen kişi "kayıtlı değilsin" görüp yeniden kayıt olmaya çalışmasın.
  if (me?.status === "pending") return { ok: false, error: REGISTRATION_PENDING };
  if (!me || me.status !== "approved") return { ok: false, error: NOT_REGISTERED };
  return { ok: true, value: { season, me } };
}

function describeExisting(found: NonNullable<ReturnType<typeof findActiveByPlayer>>): Payload {
  const { application, role } = found;
  if (application.status === "approved") return msg.info("🏆 Takımın belli", `**${application.name}** takımındasın (onaylı).`);
  if (role === "player") {
    return msg.info(
      "Zaten bir kadrodasın",
      `**${application.name}** takımının başvurusunda oyuncu olarak görünüyorsun. Değişiklik için o takımın kaptanıyla konuş.`,
    );
  }
  return msg.info("Zaten bir başvurun var", `**${application.name}** — değiştirmek için **Başvurumu Düzenle** butonunu kullan.`);
}

// ---------------------------------------------------------------- Başvur / Düzenle

async function handleApply(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const g = gate(ctx, interaction.guildId, interaction.user.id);
  if (!g.ok) return void (await respond(interaction, g.error));

  const existing = findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id);
  if (existing) return void (await respond(interaction, describeExisting(existing)));

  await interaction.showModal(buildTeamModal(TAKIM_IDS.form, `Sezon ${g.value.season.number} Takım Başvurusu`, {
    c1: [interaction.user.id],
  }));
}

async function handleEditButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const g = gate(ctx, interaction.guildId, interaction.user.id);
  if (!g.ok) return void (await respond(interaction, g.error));

  const existing = findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id);
  if (!existing) {
    return void (await respond(interaction, msg.info("Henüz bir başvurun yok", "Önce **Takım Başvurusu Yap** butonunu kullan.")));
  }
  if (existing.role === "player" || existing.application.status !== "pending") {
    return void (await respond(interaction, describeExisting(existing)));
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
        .setDescription(
          (d.logoOptional ? "Boş bırakırsan mevcut logo kalır. " : "") + `PNG/JPG, en fazla ${LOGO_MAX_BYTES / 1024} KB; takım rolünün ikonu olur.`,
        )
        .setFileUploadComponent(
          // Discord'da hiç zorunlu değil: dosya alanını göstermeyen eski Discord uygulamalarında zorunlu alan formu
          // "Bir hata oluştu" diye takıyordu (kayıtta 2026-10-04 yaşandı). Yeni başvuruda logo zorunluluğunu bot denetler.
          new FileUploadBuilder().setCustomId(TAKIM_FIELDS.logo).setMinValues(0).setMaxValues(1).setRequired(false),
        ),
      new LabelBuilder().setLabel("C1 Kaptan").setDescription("Başvuruyu gönderen C1 veya C2 olmalı.").setUserSelectMenuComponent(c1),
      new LabelBuilder().setLabel("C2 Kaptan").setUserSelectMenuComponent(c2),
      new LabelBuilder()
        .setLabel("Oyuncular")
        .setDescription(`Kaptanlar hariç ${PLAYERS_MIN}-${PLAYERS_MAX} oyuncu. Herkes lige kayıtlı olmalı.`)
        .setUserSelectMenuComponent(players),
    );
}

const MISSING_LOGO =
  "Takım logosu yüklenmemiş. Formda logo alanını görmüyorsan Discord uygulamanı güncelle ya da bilgisayardan / tarayıcıdan başvur.";

/** Formdaki dosya; alan hiç gelmediyse (dosya alanını göstermeyen eski uygulama) ya da boşsa null. */
function uploadedFile(interaction: ModalSubmitInteraction<"cached">, fieldId: string) {
  try {
    return interaction.fields.getUploadedFiles(fieldId)?.first() ?? null;
  } catch {
    return null;
  }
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
  if (!g.ok) return void (await respond(interaction, g.error));
  const { season, me } = g.value;
  const fail = (text: string) => respond(interaction, msg.error(text, APPLY_FAILED));

  // Düzenleme: başvuru bekliyor olmalı ve kişi C1/C2 olmalı.
  let editing: TeamApplication | null = null;
  if (editAppId !== null) {
    editing = findApplicationById(ctx.db, editAppId);
    const mine = findActiveByPlayer(ctx.db, season.id, me.id);
    if (!editing || editing.status !== "pending" || mine?.application.id !== editing.id || mine.role === "player") {
      return void (await fail("Bu başvuruyu düzenleyemezsin (bekleyen başvurun yok ya da kaptan değilsin)."));
    }
  }

  const name = validateTeamName(interaction.fields.getTextInputValue(TAKIM_FIELDS.name));
  if (!name.ok) return void (await fail(name.error));

  const roster = validateRosterSelection({
    submitterId: userId,
    c1: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c1)?.first()?.id,
    c2: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c2)?.first()?.id,
    players: [...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.players)?.keys() ?? [])],
  });
  if (!roster.ok) return void (await fail(roster.errors.map((e) => `• ${e}`).join("\n")));

  const logoAttachment = uploadedFile(interaction, TAKIM_FIELDS.logo);
  if (!logoAttachment && !editing) return void (await fail(MISSING_LOGO));
  if (logoAttachment) {
    const image = validateLogo(logoAttachment.contentType, logoAttachment.size);
    if (!image.ok) return void (await fail(image.error));
  }

  const resolved = resolveRoster(ctx.db, guildId, season.id, roster.value, editing?.id ?? null);
  if (!resolved.ok) return void (await fail(resolved.errors.map((e) => `• ${e}`).join("\n")));

  let newLogo: { relativePath: string; absolutePath: string } | null = null;
  if (logoAttachment) {
    const fileName = `${season.id}-${userId}-${Date.now()}.${imageExtension(logoAttachment.contentType!)}`;
    try {
      newLogo = await saveUploadFromUrl(ctx.config.dataDir, "teams", fileName, logoAttachment.url, LOGO_MAX_BYTES);
    } catch (err) {
      if (err instanceof UploadError) return void (await fail(err.message));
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
        return void (await fail("Başvuru artık düzenlenemiyor (durumu değişmiş)."));
      }
      if (newLogo) await removeFile(uploadAbsolutePath(ctx.config.dataDir, editing.logoPath));
      log.info("Takım başvurusu düzenlendi", { appId: editing.id, by: userId, season: season.number });
      await interaction.editReply({
        embeds: [
          ui
            .success("Başvurun güncellendi", `**${name.value}**`)
            .addFields({ name: "Kadro", value: rosterLines(getRoster(ctx.db, editing.id)) }),
        ],
      });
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
      await interaction.editReply({
        embeds: [
          ui
            .success("Başvurun alındı", `**${app.name}** — Sezon ${season.number}`)
            .addFields(
              { name: "Kadro", value: rosterLines(getRoster(ctx.db, app.id)) },
              { name: "Sırada ne var?", value: "Başvurular kapanana kadar **Başvurumu Düzenle** ile değiştirebilirsin. Kapanışta yetkililer onaylar; sonuç kaptanlara DM ile gelir." },
            ),
        ],
      });
    }
  } catch (err) {
    if (newLogo) await removeFile(newLogo.absolutePath);
    if (err instanceof TeamNameTakenError) {
      return void (await fail(`**${name.value}** adı bu sezonda başka bir takım tarafından kullanılıyor.`));
    }
    if (err instanceof PlayerAlreadyInTeamError) {
      // Aynı anda başka bir başvuru aynı oyuncuyu aldı.
      const who = resolved.value.find((m) => m.playerId === err.playerId);
      return void (await fail(
        who ? `${userMention(who.discordUserId)} az önce başka bir takıma eklendi; kadroyu güncelleyip tekrar dene.` : "Kadrodaki bir oyuncu az önce başka bir takıma eklendi; tekrar dene.",
      ));
    }
    throw err;
  }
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

  if (!isStaff(interaction.member, settings)) {
    await respond(interaction, NO_PERMISSION);
    return null;
  }
  const app = findApplicationById(ctx.db, appId);
  if (!app || app.guildId !== interaction.guildId) {
    await respond(interaction, NOT_FOUND);
    return null;
  }
  if (app.status !== "pending") {
    await respond(interaction, alreadyDecided(app));
    return null;
  }
  return { app, settings };
}

async function handleApprove(interaction: ButtonInteraction<"cached">, ctx: AppContext, appId: number): Promise<void> {
  const loaded = await loadForDecision(interaction, ctx, appId);
  if (!loaded) return;
  const { app, settings } = loaded;

  await interaction.deferUpdate();
  if (!approveApplication(ctx.db, appId, interaction.user.id)) {
    const fresh = findApplicationById(ctx.db, appId);
    await interaction.followUp({ ...(fresh ? alreadyDecided(fresh) : NOT_FOUND), ...EPHEMERAL });
    return;
  }

  const roster = getRoster(ctx.db, appId);
  const { roleId, warnings } = await applyTeamApprovalSideEffects(interaction, ctx, app, roster, settings.captainRoleId);
  const decision: TeamDecisionInfo = { status: "approved", decidedBy: interaction.user.id, warnings, ...(roleId ? { roleId } : {}) };
  await updateTeamStaffMessage(interaction.message, { ...app, status: "approved" }, roster, decision);

  log.info("Takım başvurusu onaylandı", { appId, by: interaction.user.id, roleId, warnings });
  const done = ui.success("Takım onaylandı", `**${app.name}** ligde. ${roleId ? `Takım rolü <@&${roleId}> kadroya verildi.` : ""}`);
  await interaction.followUp({ embeds: [withWarnings(done, warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Takım başvurusu onaylandı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [
      `**Takım:** ${app.name} (#${app.id})${roleId ? ` — rol <@&${roleId}>` : ""}`,
      `**Kadro:**\n${rosterLines(roster)}`,
      ...warnings.map((w) => `⚠️ ${w}`),
    ],
  });
}

/**
 * Takım rolünü oluştur (logo ikon olarak), kadroya takım rolü ve kaptanlara kaptan rolü ver, kaptanlara DM.
 * Sorunlar uyarı olarak döner; onay geri alınmaz.
 */
async function applyTeamApprovalSideEffects(
  interaction: ButtonInteraction<"cached">,
  ctx: AppContext,
  app: TeamApplication,
  roster: readonly RosterEntry[],
  captainRoleId: string | null,
): Promise<{ roleId: string | null; warnings: string[] }> {
  const warnings: string[] = [];
  const reason = `Takım onayı #${app.id}`;
  let roleId: string | null = null;

  try {
    const role = await interaction.guild.roles.create({ name: app.name, mentionable: true, reason });
    roleId = role.id;
    setTeamRoleId(ctx.db, app.id, role.id);

    // Logo → rol ikonu. Discord bunu yalnızca ROLE_ICONS özelliği olan (Boost 2+) sunucularda kabul eder.
    if (!interaction.guild.features.includes(GuildFeature.RoleIcons)) {
      warnings.push("Sunucu rol ikonlarını desteklemiyor (Boost seviye 2 gerekir); takım rolü logosuz oluşturuldu.");
    } else {
      try {
        await role.setIcon(uploadAbsolutePath(ctx.config.dataDir, app.logoPath), reason);
      } catch (err) {
        log.warn("Takım rolü ikonu ayarlanamadı", { err, appId: app.id });
        warnings.push("Takım logosu rol ikonu olarak eklenemedi (dosya biçimi/boyutu); rol logosuz kaldı.");
      }
    }
  } catch (err) {
    log.warn("Takım rolü oluşturulamadı", { err, appId: app.id });
    warnings.push("Takım rolü oluşturulamadı. Botun 'Rolleri Yönet' izni var mı kontrol edin.");
  }

  if (!captainRoleId) warnings.push("Kaptan rolü ayarlı değil (`/ayar kaptan-rol`); kaptanlara kaptan rolü verilmedi.");
  warnings.push(...(await applyRoleChanges(interaction.guild, roleChangesForApproval(roster, roleId, captainRoleId), reason)));

  const captains = roster.filter((m) => m.role !== "player").map((m) => m.discordUserId);
  await dmUsers(ctx, captains, {
    embeds: [
      ui
        .success("Takım başvurunuz onaylandı", `**${app.name}** bu sezon ligde! Takım rolü kadroya, kaptan rolü kaptanlara verildi.`)
        .addFields({ name: "Kadro", value: rosterLines(roster) }),
    ],
  });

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
    await interaction.editReply(fresh ? alreadyDecided(fresh) : NOT_FOUND);
    return;
  }

  const decision: TeamDecisionInfo = { status: "rejected", decidedBy: interaction.user.id, reason };
  const staffMessage = interaction.message ?? (await fetchStaffMessage(interaction, settings, app));
  if (staffMessage) await updateTeamStaffMessage(staffMessage, { ...app, status: "rejected" }, roster, decision);
  else log.warn("Red sonrası takım mesajı güncellenemedi", { appId });

  const captains = roster.filter((m) => m.role !== "player").map((m) => m.discordUserId);
  await dmUsers(ctx, captains, {
    embeds: [
      ui
        .error("Takım başvurunuz reddedildi", `**${app.name}** başvurusu yetkililer tarafından reddedildi. Kadrodaki oyuncular serbest kaldı.`)
        .addFields({ name: "Sebep", value: reason }),
    ],
  });

  log.info("Takım başvurusu reddedildi", { appId, by: interaction.user.id });
  await interaction.editReply(msg.success("Takım reddedildi", `**${app.name}** — kaptanlara sebep iletildi (DM'leri açıksa). Oyuncular serbest kaldı.`));
  await audit(ctx, interaction.guild, {
    action: "Takım başvurusu reddedildi",
    actorId: interaction.user.id,
    kind: "error",
    lines: [`**Takım:** ${app.name} (#${app.id})`, `**Sebep:** ${reason}`, `**Kadro (serbest kaldı):**\n${rosterLines(roster)}`],
  });
}

// ---------------------------------------------------------------- Yardımcılar

function alreadyDecided(app: TeamApplication): Payload {
  const by = app.decidedBy ? ` (${userMention(app.decidedBy)})` : "";
  if (app.status === "approved") return msg.info("Bu başvuru zaten işlenmiş", `✅ Onaylanmış${by}.`);
  if (app.status === "rejected") return msg.info("Bu başvuru zaten işlenmiş", `❌ Reddedilmiş${by}.`);
  return msg.info("Bu başvuru hâlâ beklemede");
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

async function dmUsers(ctx: AppContext, userIds: readonly string[], payload: Payload): Promise<void> {
  for (const id of userIds) {
    if (isDemoUser(ctx.db, id)) continue; // demo senaryosu: gerçek üyelere DM gitmesin
    const user = await ctx.client.users.fetch(id).catch(() => null);
    await user?.send(payload).catch(() => log.debug("DM gönderilemedi (DM kapalı olabilir)", { userId: id }));
  }
}
