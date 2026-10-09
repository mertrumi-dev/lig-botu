// Takım başvurusu akışı: başvur / düzenle → (kapanışta) yetkili onay-red → takım rolü.
// customId'ler: takim:apply | takim:edit | takim:form | takim:editform:<id> | takim:ids | takim:idsform
//               takim:approve:<id> | takim:reject:<id> | takim:rejectform:<id>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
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
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, insertApproved, type Player } from "../../db/players.ts";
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
import { QUICK_HELP, QUICK_PLACEHOLDER, parseQuickIdentity, type QuickIdentity } from "../../kayit/quick.ts";
import { imageExtension } from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { isDemoUser } from "../../demo/state.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { applyRoleChanges, roleChangesForApproval } from "../../takim/roles.ts";
import { shrinkLogo } from "../../takim/logo.ts";
import { playersNeedingIdentity, resolveRoster } from "../../takim/roster.ts";
import {
  TAKIM_FIELDS,
  TAKIM_IDS,
  buildTeamStaffEmbed,
  rosterLines,
  type TeamDecisionInfo,
} from "../../takim/staffMessage.ts";
import {
  LOGO_UPLOAD_MAX_BYTES,
  PLAYERS_MAX,
  PLAYERS_MIN,
  TEAM_NAME_MAX,
  TEAM_NAME_MIN,
  teamNameKey,
  validateLogo,
  validateRosterSelection,
  validateTeamName,
  type RosterShape,
} from "../../takim/validation.ts";
import { audit } from "../audit.ts";
import { isStaff } from "../permissions.ts";
import { welcomeAddedPlayer } from "../../kayit/welcome.ts";
import { teamIdChangeRow } from "./kimlik.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { TAKIM_IDS };

type Payload = { embeds: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] };
type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;

const APPLY_FAILED = "Başvuru yapılamadı";
const CLOSED = msg.warning("Takım başvuruları kapalı", "Şu an yeni başvuru veya düzenleme yapılamıyor.");
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const NOT_FOUND = msg.error("Başvuru bulunamadı.");

/** Duruma göre (ertelenmiş/cevaplanmış ya da değil) kişiye özel cevap verir. */
async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply({ ...payload, components: payload.components ?? [] });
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
    if (action === "ids" && interaction.isButton()) return handleIdsButton(interaction, ctx);
    if (action === "idsform" && interaction.isModalSubmit()) return handleIdsForm(interaction, ctx);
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
  /** Başvuranın veritabanı kaydı; ayrı kayıt adımı olmadığından (2026-10-07) henüz yoksa null. */
  readonly me: Player | null;
}

/** Başvuru açık mı? Değilse kullanıcıya gösterilecek mesaj döner. Kayıt şartı yok: kayıtsız kişi başvurunun ID adımında eklenir. */
function gate(ctx: AppContext, guildId: string, userId: string): { ok: true; value: Gate } | { ok: false; error: Payload } {
  const season = getCurrentSeason(ctx.db, guildId);
  if (!season || !season.applicationsOpen) return { ok: false, error: CLOSED };
  const found = findActiveByUser(ctx.db, guildId, userId);
  return { ok: true, value: { season, me: found?.status === "approved" ? found : null } };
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

  const existing = g.value.me ? findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id) : null;
  if (existing) return void (await respond(interaction, describeExisting(existing)));

  await interaction.showModal(buildTeamModal(TAKIM_IDS.form, `Sezon ${g.value.season.number} Takım Başvurusu`, {
    c1: [interaction.user.id],
  }));
}

async function handleEditButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const g = gate(ctx, interaction.guildId, interaction.user.id);
  if (!g.ok) return void (await respond(interaction, g.error));

  const existing = g.value.me ? findActiveByPlayer(ctx.db, g.value.season.id, g.value.me.id) : null;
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
          (d.logoOptional ? "Boş bırakırsan mevcut logo kalır. " : "") + "PNG/JPG; büyükse bot küçültür. Takım rolünün ikonu olur.",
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
        .setDescription(`Kaptanlar hariç ${PLAYERS_MIN}-${PLAYERS_MAX} oyuncu. Herkesin isim ve ID'sini sonraki adımda gireceksin.`)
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

// ---------------------------------------------------------------- Başvuru taslağı ve ID adımı
//
// Ayrı "lige kayıt" adımı kalktı (kullanıcı kararı 2026-10-07): veritabanına giriş takım başvurusuyla olur. Discord formu
// en fazla 5 alan aldığından (ad, logo, C1, C2, oyuncular) kadroda veritabanında olmayanların oyun içi isim + ID'si ikinci
// adımda (takim:ids → takim:idsform, formda en fazla 5 kişi) girilir. Bu sırada başvuru bellekte taslak olarak bekler;
// süre dolarsa ya da bot yeniden başlarsa kaptan formu baştan doldurur (veritabanına henüz hiçbir şey yazılmamıştır).

const DRAFT_TTL_MS = 15 * 60 * 1000;
const IDS_PER_MODAL = 5;

interface Draft {
  readonly guildId: string;
  readonly seasonId: number;
  readonly editAppId: number | null;
  readonly name: string;
  readonly shape: RosterShape;
  readonly logo: { readonly url: string; readonly contentType: string } | null;
  /** ID'si sorulacak kadro üyeleri (Discord ID; veritabanında onaylı kaydı olmayanlar) ve formda görünecek adları. */
  readonly missing: readonly string[];
  readonly labels: ReadonlyMap<string, string>;
  readonly entered: Map<string, QuickIdentity>;
  readonly expiresAt: number;
}

const drafts = new Map<string, Draft>();
const draftKey = (guildId: string, userId: string) => `${guildId}:${userId}`;

function takeDraft(guildId: string, userId: string): Draft | null {
  const now = Date.now();
  for (const [k, d] of drafts) if (d.expiresAt <= now) drafts.delete(k);
  return drafts.get(draftKey(guildId, userId)) ?? null;
}

const DRAFT_GONE = msg.error(
  "Başvuru taslağın bulunamadı (15 dakika geçti ya da bot yeniden başladı). Başvuru formunu baştan doldur; henüz hiçbir şey kaydedilmedi.",
  APPLY_FAILED,
);

function idsPrompt(draft: Draft, errors: readonly string[] = []): Payload {
  const left = draft.missing.filter((id) => !draft.entered.has(id));
  const embed = ui
    .warning(
      "Oyuncu bilgileri gerekli",
      `Başvurunun tamamlanması için kadroda veritabanında olmayan **${left.length}** kişinin oyun içi isim ve ID'sini gir. Kayıtlı oyunculardan ID istenmez:\n` +
        left.map((id) => `• ${userMention(id)}`).join("\n"),
    )
    .addFields({ name: "Nasıl yazılır?", value: QUICK_HELP });
  if (errors.length > 0) embed.addFields({ name: "Düzeltilmesi gerekenler", value: errors.map((e) => `• ${e}`).join("\n").slice(0, 1024) });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TAKIM_IDS.ids).setLabel("Oyuncu ID'lerini Gir").setEmoji("🪪").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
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
  const { season } = g.value;
  const fail = (text: string) => respond(interaction, msg.error(text, APPLY_FAILED));

  if (editAppId !== null) {
    const problem = editProblem(ctx, season.id, g.value.me, editAppId);
    if (problem) return void (await fail(problem));
  }

  const name = validateTeamName(interaction.fields.getTextInputValue(TAKIM_FIELDS.name));
  if (!name.ok) return void (await fail(name.error));

  const selected = [
    ...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.c1)?.values() ?? []),
    ...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.c2)?.values() ?? []),
    ...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.players)?.values() ?? []),
  ];
  const roster = validateRosterSelection({
    submitterId: userId,
    c1: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c1)?.first()?.id,
    c2: interaction.fields.getSelectedUsers(TAKIM_FIELDS.c2)?.first()?.id,
    players: [...(interaction.fields.getSelectedUsers(TAKIM_FIELDS.players)?.keys() ?? [])],
  });
  if (!roster.ok) return void (await fail(roster.errors.map((e) => `• ${e}`).join("\n")));
  const bots = selected.filter((u) => u.bot);
  if (bots.length > 0) return void (await fail(`Kadroya bot eklenemez: ${bots.map((u) => userMention(u.id)).join(", ")}`));

  const logoAttachment = uploadedFile(interaction, TAKIM_FIELDS.logo);
  if (!logoAttachment && editAppId === null) return void (await fail(MISSING_LOGO));
  if (logoAttachment) {
    const image = validateLogo(logoAttachment.contentType, logoAttachment.size);
    if (!image.ok) return void (await fail(image.error));
  }

  // Kullanıcı kararı 2026-10-09: yalnızca veritabanında onaylı kaydı olmayanların ID'si istenir; kayıtlıların ID'si
  // değişecekse başvurudan sonra kartın altındaki "ID Değiştir" ile yetkili onaylı talep açılır.
  // Düzenlemede kadroda zaten olanlar da sorulmaz.
  const current = editAppId !== null ? new Set(getRoster(ctx.db, editAppId).map((m) => m.discordUserId)) : new Set<string>();
  const missing = playersNeedingIdentity(ctx.db, guildId, roster.value.all, current);
  const draft: Draft = {
    guildId,
    seasonId: season.id,
    editAppId,
    name: name.value,
    shape: roster.value,
    logo: logoAttachment ? { url: logoAttachment.url, contentType: logoAttachment.contentType! } : null,
    missing,
    labels: new Map(selected.map((u) => [u.id, u.globalName ?? u.username])),
    entered: new Map(),
    expiresAt: Date.now() + DRAFT_TTL_MS,
  };
  if (missing.length === 0) return submitApplication(interaction, ctx, draft);

  drafts.set(draftKey(guildId, userId), draft);
  await respond(interaction, idsPrompt(draft));
}

/** Düzenlenen başvuru bekliyor olmalı ve kişi onun C1/C2'si olmalı; değilse hata metni. */
function editProblem(ctx: AppContext, seasonId: number, me: Player | null, appId: number): string | null {
  const editing = findApplicationById(ctx.db, appId);
  const mine = me ? findActiveByPlayer(ctx.db, seasonId, me.id) : null;
  if (!editing || editing.status !== "pending" || mine?.application.id !== editing.id || mine.role === "player") {
    return "Bu başvuruyu düzenleyemezsin (bekleyen başvurun yok ya da kaptan değilsin).";
  }
  return null;
}

async function handleIdsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const draft = takeDraft(interaction.guildId, interaction.user.id);
  if (!draft) return void (await respond(interaction, DRAFT_GONE));
  const batch = draft.missing.filter((id) => !draft.entered.has(id)).slice(0, IDS_PER_MODAL);
  if (batch.length === 0) return void (await respond(interaction, DRAFT_GONE));

  const modal = new ModalBuilder().setCustomId(TAKIM_IDS.idsForm).setTitle("Oyuncu İsim ve ID'leri");
  for (const id of batch) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel((draft.labels.get(id) ?? "Oyuncu").slice(0, 45))
        .setDescription("Oyun içi isim #ID mevki (mevki isteğe bağlı: GK/DEF/OS/FW)")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(`id_${id}`)
            .setStyle(TextInputStyle.Short)
            .setMinLength(5)
            .setMaxLength(60)
            .setPlaceholder(QUICK_PLACEHOLDER)
            .setRequired(true),
        ),
    );
  }
  await interaction.showModal(modal);
}

async function handleIdsForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const draft = takeDraft(interaction.guildId, interaction.user.id);
  if (!draft) return void (await respond(interaction, DRAFT_GONE));

  const errors: string[] = [];
  for (const discordId of draft.missing) {
    const field = `id_${discordId}`;
    if (draft.entered.has(discordId) || !interaction.fields.fields.has(field)) continue;
    const label = draft.labels.get(discordId) ?? discordId;
    const parsed = parseQuickIdentity(interaction.fields.getTextInputValue(field));
    if (!parsed.ok) {
      errors.push(`**${label}**: ${parsed.error}`);
      continue;
    }
    const own = findActiveByUser(ctx.db, interaction.guildId, discordId);
    if (own && own.gameId !== parsed.value.gameId) {
      errors.push(`**${label}** veritabanında **${own.gameId}** ID'siyle kayıtlı; o ID'yi yaz. ID'si değiştiyse başvurudan sonra **ID Değiştir** butonunu kullan.`);
      continue;
    }
    const owner = findActiveByGameId(ctx.db, interaction.guildId, parsed.value.gameId);
    if (owner && owner.discordUserId !== discordId) {
      errors.push(`**${label}**: ${parsed.value.gameId} ID'si başka bir oyuncuda kayıtlı (${userMention(owner.discordUserId)}). Hata varsa yetkililere yaz.`);
      continue;
    }
    const twin = [...draft.entered.entries()].find(([, v]) => v.gameId === parsed.value.gameId);
    if (twin) {
      errors.push(`**${label}**: ${parsed.value.gameId} ID'sini kadroda başka birine de yazdın.`);
      continue;
    }
    draft.entered.set(discordId, parsed.value);
  }

  if (draft.missing.some((id) => !draft.entered.has(id))) return void (await respond(interaction, idsPrompt(draft, errors)));
  await submitApplication(interaction, ctx, draft);
}

/** Kadrodakileri veritabanına işler (yeni girilenler + onay bekleyen eski kayıtlar), başvuruyu oluşturur / günceller. */
async function submitApplication(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, draft: Draft): Promise<void> {
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const fail = (text: string) => respond(interaction, msg.error(text, APPLY_FAILED));

  const g = gate(ctx, guildId, userId);
  if (!g.ok) return void (await respond(interaction, g.error));
  const { season } = g.value;
  if (season.id !== draft.seasonId) return void (await respond(interaction, DRAFT_GONE));
  if (draft.editAppId !== null) {
    const problem = editProblem(ctx, season.id, g.value.me, draft.editAppId);
    if (problem) return void (await fail(problem));
  }

  // Veritabanına giriş: yeni kişiler kaptanın yazdığı bilgiyle, onay bekleyen eski kayıtlar (kendi girdikleri bilgiyle) onaylanarak.
  const added: Player[] = [];
  for (const discordId of draft.shape.all) {
    const existing = findActiveByUser(ctx.db, guildId, discordId);
    if (existing?.status === "approved") continue;
    const info = draft.entered.get(discordId);
    if (!existing && !info) {
      // Taslak açıkken kişi kaydı silinmiş / reddedilmiş: ID'si yeniden sorulur.
      const fresh: Draft = { ...draft, missing: [...draft.missing, discordId], expiresAt: Date.now() + DRAFT_TTL_MS };
      drafts.set(draftKey(guildId, userId), fresh);
      return void (await respond(interaction, idsPrompt(fresh)));
    }
    try {
      added.push(
        insertApproved(ctx.db, {
          guildId,
          discordUserId: discordId,
          gameName: info?.gameName ?? existing!.gameName,
          gameId: info?.gameId ?? existing!.gameId,
          position: info?.position ?? existing?.position ?? null,
          addedBy: userId,
        }),
      );
    } catch (err) {
      if (err instanceof DuplicateRegistrationError) {
        return void (await fail(
          err.field === "gameId"
            ? `${userMention(discordId)} için yazılan ${info?.gameId ?? "ID"} az önce başka bir oyuncuya kaydedildi. Formu yeniden doldur.`
            : `${userMention(discordId)} az önce veritabanına eklendi; formu yeniden doldur.`,
        ));
      }
      throw err;
    }
  }
  if (added.length > 0) log.info("Oyuncular başvuruyla veritabanına eklendi", { by: userId, players: added.map((p) => p.id) });
  drafts.delete(draftKey(guildId, userId));

  const resolved = resolveRoster(ctx.db, guildId, season.id, draft.shape, draft.editAppId);
  if (!resolved.ok) return void (await fail(resolved.errors.map((e) => `• ${e}`).join("\n")));

  let newLogo: { relativePath: string; absolutePath: string } | null = null;
  if (draft.logo) {
    const fileName = `${season.id}-${userId}-${Date.now()}.${imageExtension(draft.logo.contentType)}`;
    try {
      newLogo = await saveUploadFromUrl(ctx.config.dataDir, "teams", fileName, draft.logo.url, LOGO_UPLOAD_MAX_BYTES);
      await shrinkLogo(newLogo.absolutePath);
    } catch (err) {
      if (err instanceof UploadError) return void (await fail(err.message));
      throw err;
    }
  }

  // Yeni eklenenlere rol / takma ad / ID kartı / DM; uyarılar başvuru cevabının altına (aynı uyarı bir kez).
  const warnings = new Set<string>();
  const submitter = draft.labels.get(userId) ?? interaction.user.username;
  for (const p of added) {
    for (const w of await welcomeAddedPlayer(interaction.guild, ctx, p, `**${submitter}**, **${draft.name}** takım başvurusunda`)) warnings.add(w);
  }
  const addedField = added.length > 0
    ? [{ name: "Veritabanına eklenenler", value: added.map((p) => `${userMention(p.discordUserId)} — ${p.gameName} ${p.gameId}`).join("\n").slice(0, 1024) }]
    : [];

  const nameKey = teamNameKey(draft.name);
  try {
    if (draft.editAppId !== null) {
      const editing = findApplicationById(ctx.db, draft.editAppId)!;
      const ok = updateApplication(ctx.db, editing.id, {
        name: draft.name,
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
      const done = ui
        .success("Başvurun güncellendi", `**${draft.name}**`)
        .addFields({ name: "Kadro", value: rosterLines(getRoster(ctx.db, editing.id)) }, ...addedField, ID_CHANGE_FIELD);
      await interaction.editReply({ embeds: [withWarnings(done, [...warnings])], components: [teamIdChangeRow(editing.id)] });
    } else {
      const app = createApplication(ctx.db, {
        seasonId: season.id,
        guildId,
        name: draft.name,
        nameKey,
        logoPath: newLogo!.relativePath,
        submittedBy: userId,
        roster: resolved.value,
      });
      log.info("Takım başvurusu alındı", { appId: app.id, by: userId, season: season.number, name: app.name });
      const done = ui
        .success("Başvurun alındı", `**${app.name}** — Sezon ${season.number}`)
        .addFields(
          { name: "Kadro", value: rosterLines(getRoster(ctx.db, app.id)) },
          ...addedField,
          ID_CHANGE_FIELD,
          { name: "Sırada ne var?", value: "Başvurular kapanana kadar **Başvurumu Düzenle** ile değiştirebilirsin. Kapanışta yetkililer onaylar; sonuç kaptanlara DM ile gelir." },
        );
      await interaction.editReply({ embeds: [withWarnings(done, [...warnings])], components: [teamIdChangeRow(app.id)] });
    }
  } catch (err) {
    if (newLogo) await removeFile(newLogo.absolutePath);
    if (err instanceof TeamNameTakenError) {
      return void (await fail(`**${draft.name}** adı bu sezonda başka bir takım tarafından kullanılıyor.`));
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

const ID_CHANGE_FIELD = {
  name: "ID değişecek mi?",
  value: "Kayıtlı oyuncuların ID'si sorulmadı, kayıttaki bilgi kullanıldı. Birinin isim/ID'si değiştiyse **ID Değiştir**'e bas; yetkili onaylayınca güncellenir.",
};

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
