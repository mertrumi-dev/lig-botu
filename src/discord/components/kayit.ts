// Kayıt akışı: buton → form → yetkili kanalı → onay/red.
// customId'ler: kayit:apply | kayit:form | kayit:approve:<id> | kayit:reject:<id> | kayit:rejectform:<id>
//               kayit:manual | kayit:manualform (yetkili oyuncuyu doğrudan kaydeder)

import {
  AttachmentBuilder,
  DiscordAPIError,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  userMention,
  UserSelectMenuBuilder,
  type ButtonInteraction,
  type Guild,
  type Message,
  type ModalSubmitInteraction,
} from "discord.js";
import { unlink } from "node:fs/promises";
import {
  DuplicateRegistrationError,
  approve,
  deletePending,
  findActiveByGameId,
  findActiveByUser,
  findById,
  insertPending,
  reject,
  setStaffMessageId,
  type Player,
} from "../../db/players.ts";
import { getGuildSettings, type GuildSettings } from "../../db/settings.ts";
import { upsertIdCard } from "../../kayit/idCard.ts";
import { POSITIONS, POSITION_KEYS, parsePosition } from "../../kayit/positions.ts";
import {
  FORM_FIELDS,
  KAYIT_IDS,
  avatarAttachmentName,
  buildStaffButtons,
  buildStaffEmbed,
  type DecisionInfo,
} from "../../kayit/staffMessage.ts";
import {
  GAME_NAME_MAX,
  GAME_NAME_MIN,
  IMAGE_MAX_BYTES,
  imageExtension,
  validateGameId,
  validateGameName,
  validateImage,
} from "../../kayit/validation.ts";
import { log } from "../../logger.ts";
import { UploadError, saveUploadFromUrl, uploadAbsolutePath } from "../../storage/uploads.ts";
import { audit } from "../audit.ts";
import { setMemberNickname } from "../nickname.ts";
import { hasPermission, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { KAYIT_IDS };

const NOT_CONFIGURED = msg.error(
  "Kayıt sistemi henüz hazır değil (yetkili kanalı ayarlanmamış). Lütfen yetkililere haber ver.",
  "Kayıt yapılamadı",
);
const NO_PERMISSION = msg.error("Bu işlem için yetkin yok.", "Yetki yok");
const NOT_FOUND = msg.error("Kayıt bulunamadı.");
const REG_FAILED = "Kayıt yapılamadı";

export const kayitHandler: ComponentHandler = {
  prefix: "kayit",
  async execute(interaction, ctx) {
    const [, action, arg] = interaction.customId.split(":");
    const playerId = arg ? Number.parseInt(arg, 10) : Number.NaN;

    if (action === "apply" && interaction.isButton()) return handleApply(interaction, ctx);
    if (action === "form" && interaction.isModalSubmit()) return handleForm(interaction, ctx);
    if (action === "approve" && interaction.isButton() && Number.isInteger(playerId)) {
      return handleApprove(interaction, ctx, playerId);
    }
    if (action === "reject" && interaction.isButton() && Number.isInteger(playerId)) {
      return handleRejectButton(interaction, ctx, playerId);
    }
    if (action === "rejectform" && interaction.isModalSubmit() && Number.isInteger(playerId)) {
      return handleRejectForm(interaction, ctx, playerId);
    }
    if (action === "manual" && interaction.isButton()) return handleManualButton(interaction, ctx);
    if (action === "manualform" && interaction.isModalSubmit()) return handleManualForm(interaction, ctx);

    log.warn("Geçersiz kayıt customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

// ---------------------------------------------------------------- Oyuncu tarafı

const ALREADY_APPROVED = (p: Player) =>
  msg.info("🪪 Zaten kayıtlısın", `Kayıtlı bilgin: **${p.gameName}${p.gameId}**\nİsim/ID değişikliği için kayıt panelindeki **İsim/ID Değişikliği İste** butonunu kullan (sezonda 1 hak).`);
const PENDING = msg.warning("Kaydın onay bekliyor", "Yetkililer onayladığında sana haber verilecek.");

async function handleApply(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!settings.staffChannelId) {
    await interaction.reply({ ...NOT_CONFIGURED, ...EPHEMERAL });
    return;
  }

  const existing = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (existing?.status === "approved") {
    await interaction.reply({ ...ALREADY_APPROVED(existing), ...EPHEMERAL });
    return;
  }
  if (existing?.status === "pending") {
    // Yetkili kartı hiç gönderilemediyse (gönderirken bot kapandı) ya da silindiyse yeniden gönderilir; yoksa kimse onaylayamaz,
    // oyuncu sonsuza dek beklerdi. Kart kontrolü ağ işlemi: önce "bekle".
    await interaction.deferReply(EPHEMERAL);
    if (!repostingCards.has(existing.id) && (await staffCardMissing(interaction.guild, settings, existing))) {
      repostingCards.add(existing.id);
      try {
        const sent = await postToStaffChannel(interaction.guild, ctx, settings, existing, interaction.user.tag);
        if (sent) {
          setStaffMessageId(ctx.db, existing.id, sent.id);
          log.info("Kayıt kartı yeniden gönderildi", { playerId: existing.id, userId: interaction.user.id });
        }
      } finally {
        repostingCards.delete(existing.id);
      }
    }
    await interaction.editReply(PENDING);
    return;
  }

  // Ayrı "lige kayıt" adımı kalktı (2026-10-07): oyuncu, takım başvurusunda ya da transferde kaptanın girdiği
  // isim + ID ile veritabanına eklenir. Eski panellerdeki "Lige Kayıt Ol" butonu yalnızca bunu anlatır.
  await interaction.reply({ ...REGISTRATION_REMOVED, ...EPHEMERAL });
}

const REGISTRATION_REMOVED = msg.info(
  "🪪 Ayrı kayıt yok",
  "Lige ayrıca kayıt olman gerekmiyor. Takım başvurusunda ya da transferde kaptan oyun içi ismini ve ID'ni girer; " +
    "böylece veritabanına eklenirsin. Kendi takımını kuracaksan doğrudan **Takım Başvurusu Yap** butonunu kullan.",
);

/** Aynı oyuncu butona art arda basınca kart iki kez gönderilmesin. */
const repostingCards = new Set<number>();
const GONE_CODES = new Set([10003, 10008]); // Unknown Channel, Unknown Message

/** Bekleyen kaydın yetkili kartı kesin yok mu (hiç gönderilmemiş ya da silinmiş)? Geçici hata "var" sayılır (çift kart olmasın). */
async function staffCardMissing(guild: Guild, settings: GuildSettings, player: Player): Promise<boolean> {
  if (!player.staffMessageId) return true;
  try {
    const channel = await guild.channels.fetch(settings.staffChannelId!);
    if (!channel || !channel.isTextBased()) return true;
    await channel.messages.fetch(player.staffMessageId);
    return false;
  } catch (err) {
    return err instanceof DiscordAPIError && typeof err.code === "number" && GONE_CODES.has(err.code);
  }
}

export function buildRegistrationModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(KAYIT_IDS.form)
    .setTitle("Lige Kayıt")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyun içi isim")
        .setDescription("Oyundaki adın, birebir aynı yazılmalı.")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FORM_FIELDS.name)
            .setStyle(TextInputStyle.Short)
            .setMinLength(GAME_NAME_MIN)
            .setMaxLength(GAME_NAME_MAX)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Oyun içi ID")
        .setDescription("# ile başlayan ID. Örnek: #c48f57")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FORM_FIELDS.id)
            .setStyle(TextInputStyle.Short)
            .setMinLength(3)
            .setMaxLength(13)
            .setPlaceholder("#c48f57")
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Mevki")
        .setDescription("Sahada oynadığın yer (4v4): kaleci, defans, orta saha, forvet.")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(FORM_FIELDS.position)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(POSITION_KEYS.map((p) => new StringSelectMenuOptionBuilder().setValue(p).setLabel(`${POSITIONS[p].short} — ${POSITIONS[p].label}`))),
        ),
      new LabelBuilder()
        .setLabel("Oyun içi profil ekran görüntüsü")
        .setDescription("Oyundaki profil sayfanın ekran görüntüsü. PNG, JPG veya WEBP; en fazla 8 MB.")
        .setFileUploadComponent(
          // Zorunlu değil: dosya alanını göstermeyen eski Discord uygulamalarında form Discord'da "Bir hata oluştu"
          // diye takılıyordu. Eksikse aşağıda bot anlaşılır bir mesajla reddeder.
          new FileUploadBuilder().setCustomId(FORM_FIELDS.image).setMinValues(0).setMaxValues(1).setRequired(false),
        ),
    );
}

async function handleForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  // Resim indirme ağ işlemi; 3 sn sınırını aşmamak için önce "bekle" deriz.
  await interaction.deferReply(EPHEMERAL);
  const guildId = interaction.guildId;
  const userId = interaction.user.id;

  const settings = getGuildSettings(ctx.db, guildId);
  if (!settings.staffChannelId) {
    await interaction.editReply(NOT_CONFIGURED);
    return;
  }

  const fail = (text: string) => interaction.editReply(msg.error(text, REG_FAILED));

  const name = validateGameName(interaction.fields.getTextInputValue(FORM_FIELDS.name));
  if (!name.ok) return void (await fail(name.error));
  const gameId = validateGameId(interaction.fields.getTextInputValue(FORM_FIELDS.id));
  if (!gameId.ok) return void (await fail(gameId.error));
  const position = parsePosition(interaction.fields.getStringSelectValues(FORM_FIELDS.position)[0]);
  if (!position) return void (await fail("Mevki seçilmedi."));

  const attachment = uploadedImage(interaction);
  if (!attachment) return void (await fail(MISSING_IMAGE));
  const image = validateImage(attachment.contentType, attachment.size);
  if (!image.ok) return void (await fail(image.error));

  // Ön kontrol: kullanıcıya anlaşılır mesaj vermek için. Asıl kilit veritabanı indeksinde.
  const byUser = findActiveByUser(ctx.db, guildId, userId);
  if (byUser) {
    await interaction.editReply(byUser.status === "approved" ? ALREADY_APPROVED(byUser) : PENDING);
    return;
  }
  if (findActiveByGameId(ctx.db, guildId, gameId.value)) {
    await fail(`**${gameId.value}** ID'si başka bir kayıtta kullanılıyor. ID'ni kontrol et; sence hata varsa yetkililere başvur.`);
    return;
  }

  const fileName = `${userId}-${Date.now()}.${imageExtension(attachment.contentType!)}`;
  let saved;
  try {
    saved = await saveUploadFromUrl(ctx.config.dataDir, "players", fileName, attachment.url, IMAGE_MAX_BYTES);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }

  let player: Player;
  try {
    player = insertPending(ctx.db, {
      guildId,
      discordUserId: userId,
      gameName: name.value,
      gameId: gameId.value,
      avatarPath: saved.relativePath,
      position,
    });
  } catch (err) {
    await removeFile(saved.absolutePath);
    if (err instanceof DuplicateRegistrationError) {
      await fail(
        err.field === "discordUser" ? "Zaten aktif bir kaydın var." : `**${gameId.value}** ID'si başka bir kayıtta kullanılıyor.`,
      );
      return;
    }
    throw err;
  }

  const staffMessage = await postToStaffChannel(interaction.guild, ctx, settings, player, interaction.user.tag);
  if (!staffMessage) {
    // Yetkililere ulaşmayan başvuru "kayboldu" sanılmasın: geri al, kullanıcıya söyle.
    deletePending(ctx.db, player.id);
    await removeFile(saved.absolutePath);
    await fail("Başvurun yetkili kanalına iletilemedi. Lütfen yetkililere haber ver ve daha sonra tekrar dene.");
    return;
  }
  setStaffMessageId(ctx.db, player.id, staffMessage.id);

  log.info("Kayıt başvurusu alındı", { playerId: player.id, userId, gameId: gameId.value });
  const done = ui
    .success("Kaydın alındı", "Yetkililer onayladığında sana haber verilecek.")
    .addFields(
      { name: "Oyun içi isim", value: player.gameName, inline: true },
      { name: "Oyun ID", value: player.gameId, inline: true },
    );
  await interaction.editReply({ embeds: [done] });
}

const MISSING_IMAGE =
  "Oyun içi profil ekran görüntüsü yüklenmemiş. Formda ekran görüntüsü alanını görmüyorsan Discord uygulamanı güncelle " +
  "ya da bilgisayardan / tarayıcıdan kayıt ol.";

/** Formdaki ekran görüntüsü; alan hiç gelmediyse (eski uygulama) ya da boşsa null. */
function uploadedImage(interaction: ModalSubmitInteraction<"cached">) {
  try {
    return interaction.fields.getUploadedFiles(FORM_FIELDS.image)?.first() ?? null;
  } catch {
    return null;
  }
}

async function postToStaffChannel(
  guild: Guild,
  ctx: AppContext,
  settings: GuildSettings,
  player: Player,
  discordTag: string,
  decision?: DecisionInfo,
): Promise<Message | null> {
  try {
    const channel = await guild.channels.fetch(settings.staffChannelId!);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) {
      log.error("Yetkili kanalı bulunamadı veya yazılabilir değil", { channelId: settings.staffChannelId });
      return null;
    }
    const file = new AttachmentBuilder(uploadAbsolutePath(ctx.config.dataDir, player.avatarPath), {
      name: avatarAttachmentName(player),
    });
    return await channel.send({
      embeds: [buildStaffEmbed(player, discordTag, decision)],
      components: decision ? [] : [buildStaffButtons(player.id)],
      files: [file],
    });
  } catch (err) {
    log.error("Yetkili kanalına gönderim başarısız", { err, channelId: settings.staffChannelId, playerId: player.id });
    return null;
  }
}

async function removeFile(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (err) {
    log.warn("Dosya silinemedi", { err, path });
  }
}

// ---------------------------------------------------------------- Yetkili tarafı

async function handleApprove(interaction: ButtonInteraction<"cached">, ctx: AppContext, playerId: number): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) {
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  if (!settings.registeredRoleId) {
    await interaction.reply({
      ...msg.error("Önce `/ayar kayitli-rol` ile kayıtlı oyuncu rolünü ayarlayın.", "Kayıtlı rolü ayarlanmamış"),
      ...EPHEMERAL,
    });
    return;
  }

  const player = findById(ctx.db, playerId);
  if (!player || player.guildId !== interaction.guildId) {
    await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL });
    return;
  }
  if (player.status !== "pending") {
    await interaction.reply({ ...alreadyDecided(player), ...EPHEMERAL });
    return;
  }

  // Rol/takma ad işlemleri ağ çağrısı; önce butonu "işleniyor" durumuna al.
  await interaction.deferUpdate();

  if (!approve(ctx.db, playerId, interaction.user.id)) {
    // Aynı anda başka bir yetkili işledi.
    const fresh = findById(ctx.db, playerId);
    await interaction.followUp({ ...(fresh ? alreadyDecided(fresh) : NOT_FOUND), ...EPHEMERAL });
    return;
  }

  const warnings = await applyApprovalSideEffects(interaction.guild, settings.registeredRoleId, player);
  const idCardWarning = await upsertIdCard(interaction.guild, ctx, settings, player);
  if (idCardWarning) warnings.push(idCardWarning);
  const decision: DecisionInfo = { status: "approved", decidedBy: interaction.user.id, warnings };
  await updateStaffMessage(interaction.message, player, decision);

  log.info("Kayıt onaylandı", { playerId, by: interaction.user.id, warnings });
  const done = ui.success("Kayıt onaylandı", `**${player.gameName}${player.gameId}** artık kayıtlı.`);
  await interaction.followUp({ embeds: [withWarnings(done, warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Kayıt onaylandı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Oyuncu:** ${userMention(player.discordUserId)} — ${player.gameName}${player.gameId}`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

/** Rol ver, takma adı oyun ismi yap, DM gönder. Hiçbiri onayı geri almaz; sorunlar uyarı olarak döner. */
async function applyApprovalSideEffects(
  guild: Guild,
  registeredRoleId: string,
  player: Player,
): Promise<string[]> {
  const warnings: string[] = [];
  const nickname = player.gameName;

  const member = await guild.members.fetch(player.discordUserId).catch(() => null);
  if (!member) {
    warnings.push("Oyuncu sunucuda bulunamadı; rol ve takma ad verilemedi.");
    return warnings;
  }

  try {
    await member.roles.add(registeredRoleId, `Kayıt onayı #${player.id}`);
  } catch (err) {
    log.warn("Rol verilemedi", { err, playerId: player.id, roleId: registeredRoleId });
    warnings.push("Rol verilemedi. Botun rolü, kayıtlı rolünün üstünde mi ve 'Rolleri Yönet' izni var mı kontrol edin.");
  }

  const nicknameWarning = await setMemberNickname(member, nickname, `Kayıt onayı #${player.id}`);
  if (nicknameWarning) warnings.push(nicknameWarning);

  await member
    .send({
      embeds: [
        ui
          .success("TYL lig kaydın onaylandı", "Artık ligde oynayabilir ve takım başvurularına katılabilirsin.")
          .addFields(
            { name: "Oyun içi isim", value: player.gameName, inline: true },
            { name: "Oyun ID", value: player.gameId, inline: true },
            { name: "Takma adın", value: nickname, inline: true },
          ),
      ],
    })
    .catch(() => log.debug("Onay DM'i gönderilemedi (DM kapalı olabilir)", { userId: player.discordUserId }));

  return warnings;
}

async function handleRejectButton(
  interaction: ButtonInteraction<"cached">,
  ctx: AppContext,
  playerId: number,
): Promise<void> {
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) {
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  const player = findById(ctx.db, playerId);
  if (!player || player.guildId !== interaction.guildId) {
    await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL });
    return;
  }
  if (player.status !== "pending") {
    await interaction.reply({ ...alreadyDecided(player), ...EPHEMERAL });
    return;
  }

  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(KAYIT_IDS.rejectForm(playerId))
      .setTitle(`Kaydı Reddet #${playerId}`)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Red sebebi")
          .setDescription("Oyuncuya DM ile iletilir.")
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(FORM_FIELDS.reason)
              .setStyle(TextInputStyle.Paragraph)
              .setMinLength(3)
              .setMaxLength(300)
              .setRequired(true),
          ),
      ),
  );
}

async function handleRejectForm(
  interaction: ModalSubmitInteraction<"cached">,
  ctx: AppContext,
  playerId: number,
): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const settings = getGuildSettings(ctx.db, interaction.guildId);
  if (!isStaff(interaction.member, settings)) {
    await interaction.editReply(NO_PERMISSION);
    return;
  }

  const reason = interaction.fields.getTextInputValue(FORM_FIELDS.reason).trim();
  const player = findById(ctx.db, playerId);
  if (!player || player.guildId !== interaction.guildId) {
    await interaction.editReply(NOT_FOUND);
    return;
  }
  if (!reject(ctx.db, playerId, interaction.user.id, reason)) {
    const fresh = findById(ctx.db, playerId);
    await interaction.editReply(fresh ? alreadyDecided(fresh) : NOT_FOUND);
    return;
  }

  const decision: DecisionInfo = { status: "rejected", decidedBy: interaction.user.id, reason };
  const staffMessage = interaction.message ?? (await fetchStaffMessage(interaction, settings, player));
  if (staffMessage) await updateStaffMessage(staffMessage, player, decision);
  else log.warn("Red sonrası yetkili mesajı güncellenemedi", { playerId });

  const user = await interaction.client.users.fetch(player.discordUserId).catch(() => null);
  await user
    ?.send({
      embeds: [
        ui
          .error("TYL lig kaydın reddedildi", "Bilgilerini düzeltip yeniden kayıt olabilirsin.")
          .addFields({ name: "Sebep", value: reason }),
      ],
    })
    .catch(() => log.debug("Red DM'i gönderilemedi (DM kapalı olabilir)", { userId: player.discordUserId }));

  log.info("Kayıt reddedildi", { playerId, by: interaction.user.id });
  await interaction.editReply(msg.success("Kayıt reddedildi", "Oyuncuya sebep iletildi (DM'i açıksa)."));
  await audit(ctx, interaction.guild, {
    action: "Kayıt reddedildi",
    actorId: interaction.user.id,
    kind: "error",
    lines: [`**Oyuncu:** ${userMention(player.discordUserId)} — ${player.gameName}${player.gameId}`, `**Sebep:** ${reason}`],
  });
}

// ---------------------------------------------------------------- Manuel kayıt (yetkili)
// Formu kendisi gönderemeyen oyuncu (ör. dosya alanını göstermeyen Discord uygulaması) profil ekran görüntüsünü
// yetkiliye iletir; yetkili oyuncuyu seçip bilgileri girer, kayıt doğrudan onaylı olur (rol, takma ad, ID kartı).

const MANUAL_FAILED = "Manuel kayıt yapılamadı";

async function handleManualButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  if (!hasPermission(interaction.member, ctx.db, "oyuncu-duzenle")) {
    log.warn("Yetkisiz manuel kayıt denemesi", { userId: interaction.user.id });
    await interaction.reply({ ...NO_PERMISSION, ...EPHEMERAL });
    return;
  }
  await interaction.showModal(buildManualModal());
}

export function buildManualModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(KAYIT_IDS.manualForm)
    .setTitle("Manuel Kayıt")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyuncu")
        .setDescription("Kaydedilecek Discord üyesi.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(FORM_FIELDS.player).setMinValues(1).setMaxValues(1)),
      new LabelBuilder()
        .setLabel("Oyun içi isim")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FORM_FIELDS.name)
            .setStyle(TextInputStyle.Short)
            .setMinLength(GAME_NAME_MIN)
            .setMaxLength(GAME_NAME_MAX)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Oyun içi ID")
        .setDescription("# ile başlayan ID. Örnek: #c48f57")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(FORM_FIELDS.id)
            .setStyle(TextInputStyle.Short)
            .setMinLength(3)
            .setMaxLength(13)
            .setPlaceholder("#c48f57")
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Mevki")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(FORM_FIELDS.position)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(POSITION_KEYS.map((p) => new StringSelectMenuOptionBuilder().setValue(p).setLabel(`${POSITIONS[p].short} — ${POSITIONS[p].label}`))),
        ),
      new LabelBuilder()
        .setLabel("Oyun içi profil ekran görüntüsü")
        .setDescription("Oyuncunun size gönderdiği profil ekran görüntüsü. PNG, JPG veya WEBP; en fazla 8 MB.")
        .setFileUploadComponent(
          new FileUploadBuilder().setCustomId(FORM_FIELDS.image).setMinValues(0).setMaxValues(1).setRequired(false),
        ),
    );
}

async function handleManualForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const guildId = interaction.guildId;
  const fail = (text: string) => interaction.editReply(msg.error(text, MANUAL_FAILED));

  if (!hasPermission(interaction.member, ctx.db, "oyuncu-duzenle")) {
    log.warn("Yetkisiz manuel kayıt denemesi", { userId: interaction.user.id });
    await interaction.editReply(NO_PERMISSION);
    return;
  }
  const settings = getGuildSettings(ctx.db, guildId);
  if (!settings.registeredRoleId) {
    return void (await fail("Önce `/ayar kayitli-rol` ile kayıtlı oyuncu rolünü ayarlayın."));
  }

  const target = interaction.fields.getSelectedUsers(FORM_FIELDS.player)?.first();
  if (!target) return void (await fail("Oyuncu seçilmedi."));
  if (target.bot) return void (await fail("Bot hesapları kaydedilemez."));
  const name = validateGameName(interaction.fields.getTextInputValue(FORM_FIELDS.name));
  if (!name.ok) return void (await fail(name.error));
  const gameId = validateGameId(interaction.fields.getTextInputValue(FORM_FIELDS.id));
  if (!gameId.ok) return void (await fail(gameId.error));
  const position = parsePosition(interaction.fields.getStringSelectValues(FORM_FIELDS.position)[0]);
  if (!position) return void (await fail("Mevki seçilmedi."));
  const attachment = uploadedImage(interaction);
  if (!attachment) return void (await fail("Oyuncunun oyun içi profil ekran görüntüsünü yükle."));
  const image = validateImage(attachment.contentType, attachment.size);
  if (!image.ok) return void (await fail(image.error));

  const existing = findActiveByUser(ctx.db, guildId, target.id);
  if (existing?.status === "approved") {
    return void (await fail(`${userMention(target.id)} zaten kayıtlı: **${existing.gameName}${existing.gameId}**. Değişiklik için **Oyuncu İsim/ID Güncelle**.`));
  }
  if (existing?.status === "pending") {
    return void (await fail(`${userMention(target.id)} için bekleyen bir başvuru var; yetkili kanalından onaylayın ya da reddedin.`));
  }
  if (findActiveByGameId(ctx.db, guildId, gameId.value)) {
    return void (await fail(`**${gameId.value}** ID'si başka bir kayıtta kullanılıyor.`));
  }

  const fileName = `${target.id}-${Date.now()}.${imageExtension(attachment.contentType!)}`;
  let saved;
  try {
    saved = await saveUploadFromUrl(ctx.config.dataDir, "players", fileName, attachment.url, IMAGE_MAX_BYTES);
  } catch (err) {
    if (err instanceof UploadError) return void (await fail(err.message));
    throw err;
  }

  let player: Player;
  try {
    player = insertPending(ctx.db, {
      guildId,
      discordUserId: target.id,
      gameName: name.value,
      gameId: gameId.value,
      avatarPath: saved.relativePath,
      position,
    });
  } catch (err) {
    await removeFile(saved.absolutePath);
    if (err instanceof DuplicateRegistrationError) {
      await fail(err.field === "discordUser" ? "Bu üyenin zaten aktif bir kaydı var." : `**${gameId.value}** ID'si başka bir kayıtta kullanılıyor.`);
      return;
    }
    throw err;
  }
  approve(ctx.db, player.id, interaction.user.id);

  const warnings = await applyApprovalSideEffects(interaction.guild, settings.registeredRoleId, player);
  const idCardWarning = await upsertIdCard(interaction.guild, ctx, settings, player);
  if (idCardWarning) warnings.push(idCardWarning);
  const decision: DecisionInfo = { status: "approved", decidedBy: interaction.user.id, warnings };
  // Yetkili kanalına onaylı kart: başvurularla aynı yerde kaydın izi kalsın.
  const staffMessage = settings.staffChannelId ? await postToStaffChannel(interaction.guild, ctx, settings, player, target.tag, decision) : null;
  if (staffMessage) setStaffMessageId(ctx.db, player.id, staffMessage.id);
  else warnings.push("Kayıt kartı yetkili kanalına atılamadı (kayıt yine de tamam).");

  log.info("Manuel kayıt yapıldı", { playerId: player.id, userId: target.id, by: interaction.user.id, warnings });
  const done = ui.success("Oyuncu kaydedildi", `${userMention(target.id)} artık kayıtlı: **${player.gameName}${player.gameId}** · ${POSITIONS[position].label}.`);
  await interaction.editReply({ embeds: [withWarnings(done, warnings)] });
  await audit(ctx, interaction.guild, {
    action: "Manuel kayıt",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Oyuncu:** ${userMention(player.discordUserId)} — ${player.gameName}${player.gameId}`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Yardımcılar

function alreadyDecided(player: Player) {
  const by = player.decidedBy ? ` (<@${player.decidedBy}>)` : "";
  if (player.status === "approved") return msg.info("Bu kayıt zaten işlenmiş", `✅ Onaylanmış${by}.`);
  if (player.status === "rejected") return msg.info("Bu kayıt zaten işlenmiş", `❌ Reddedilmiş${by}.`);
  return msg.info("Bu kayıt hâlâ beklemede");
}

async function updateStaffMessage(message: Message, player: Player, decision: DecisionInfo): Promise<void> {
  const tag = message.embeds[0]?.fields.find((f) => f.name === "Discord")?.value.match(/\((.+)\)$/)?.[1] ?? "?";
  try {
    await message.edit({ embeds: [buildStaffEmbed(player, tag, decision)], components: [] });
  } catch (err) {
    log.warn("Yetkili mesajı güncellenemedi", { err, playerId: player.id, messageId: message.id });
  }
}

async function fetchStaffMessage(
  interaction: ModalSubmitInteraction<"cached">,
  settings: GuildSettings,
  player: Player,
): Promise<Message | null> {
  if (!settings.staffChannelId || !player.staffMessageId) return null;
  try {
    const channel = await interaction.guild.channels.fetch(settings.staffChannelId);
    if (!channel || !channel.isTextBased()) return null;
    return await channel.messages.fetch(player.staffMessageId);
  } catch {
    return null;
  }
}
