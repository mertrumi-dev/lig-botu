// Kendi kendine kayıt penceresi (kullanıcı kararı 2026-10-07): veritabanında olmayan üye ELO / Ranked oynamak isteyince
// bu form açılır; isim + ID + mevki girilince yetkili onayı olmadan veritabanına eklenir. Kayıt olmadan ELO/Ranked oynanmaz.

import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  userMention,
  type ModalSubmitInteraction,
} from "discord.js";
import { DuplicateRegistrationError, findActiveByGameId, findActiveByUser, insertApproved, type Player } from "../db/players.ts";
import type { AppContext } from "../discord/types.ts";
import { msg, ui } from "../discord/ui.ts";
import { log } from "../logger.ts";
import { POSITIONS, POSITION_KEYS, parsePosition } from "./positions.ts";
import { FORM_FIELDS } from "./staffMessage.ts";
import { GAME_NAME_MAX, GAME_NAME_MIN, validateGameId, validateGameName } from "./validation.ts";
import { welcomeAddedPlayer } from "./welcome.ts";

export function buildSelfRegisterModal(customId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle("Oyuncu Kaydı")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyun içi isim")
        .setDescription("Oyundaki adın, birebir aynı yazılmalı.")
        .setTextInputComponent(
          new TextInputBuilder().setCustomId(FORM_FIELDS.name).setStyle(TextInputStyle.Short).setMinLength(GAME_NAME_MIN).setMaxLength(GAME_NAME_MAX).setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("Oyun içi ID")
        .setDescription("# ile başlayan ID. Örnek: #c48f57. Daha önce kayıtlıysan aynı ID ile eski kaydından devam edersin.")
        .setTextInputComponent(
          new TextInputBuilder().setCustomId(FORM_FIELDS.id).setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(13).setPlaceholder("#c48f57").setRequired(true),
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
    );
}

/** Formu işler (çağıran önce deferReply yapmış olmalı). Başarılıysa oyuncu döner; hata mesajını kendisi yazar. */
export async function submitSelfRegister(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext): Promise<Player | null> {
  const fail = async (text: string) => {
    await interaction.editReply(msg.error(text, "Kayıt yapılamadı"));
    return null;
  };
  const existing = findActiveByUser(ctx.db, interaction.guildId, interaction.user.id);
  if (existing?.status === "approved") return existing;

  const name = validateGameName(interaction.fields.getTextInputValue(FORM_FIELDS.name));
  if (!name.ok) return fail(name.error);
  const gameId = validateGameId(interaction.fields.getTextInputValue(FORM_FIELDS.id));
  if (!gameId.ok) return fail(gameId.error);
  const position = parsePosition(interaction.fields.getStringSelectValues(FORM_FIELDS.position)[0]);
  if (!position) return fail("Mevki seçilmedi.");
  const owner = findActiveByGameId(ctx.db, interaction.guildId, gameId.value);
  if (owner && owner.discordUserId !== interaction.user.id) {
    return fail(`**${gameId.value}** ID'si başka bir hesapta kayıtlı (${userMention(owner.discordUserId)}). ID'ni kontrol et; hata varsa yetkililere yaz.`);
  }

  let player: Player;
  try {
    player = insertApproved(ctx.db, {
      guildId: interaction.guildId,
      discordUserId: interaction.user.id,
      gameName: existing?.gameName ?? name.value,
      gameId: existing?.gameId ?? gameId.value,
      position: existing?.position ?? position,
      addedBy: interaction.user.id,
    });
  } catch (err) {
    if (err instanceof DuplicateRegistrationError) return fail("Bu hesap ya da ID az önce kaydedildi; tekrar dene.");
    throw err;
  }
  log.info("Oyuncu kendi kaydını yaptı", { playerId: player.id, userId: interaction.user.id });
  const warnings = await welcomeAddedPlayer(interaction.guild, ctx, player, null);
  if (warnings.length > 0) log.warn("Kayıt sonrası uyarılar", { playerId: player.id, warnings });
  return player;
}

export const SELF_REGISTERED = (p: Player) =>
  ui.success("Kaydın tamam", `**${p.gameName} ${p.gameId}** olarak veritabanına eklendin. Şimdi butona tekrar basabilirsin.`);
