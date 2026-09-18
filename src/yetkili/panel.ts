// Yetkili panelinin görünümü (embed + butonlar) ve formları. Tek yerde üretilir.
// customId'ler: yetkili:yetki | yetkili:yetkiform | yetkili:liste | yetkili:oyuncu | yetkili:oyuncuform

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import { GAME_NAME_MAX } from "../kayit/validation.ts";
import { PERMISSIONS, PERMISSION_KEYS } from "./permissions.ts";

export const YETKILI_IDS = {
  manage: "yetkili:yetki",
  manageForm: "yetkili:yetkiform",
  list: "yetkili:liste",
  player: "yetkili:oyuncu",
  playerForm: "yetkili:oyuncuform",
} as const;

export const YETKILI_FIELDS = { user: "kisi", permissions: "yetkiler", player: "oyuncu", name: "isim", id: "id" } as const;

const PANEL_COLOR = 0x5865f2;

export function buildYetkiliPanel(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const embed = new EmbedBuilder()
    .setColor(PANEL_COLOR)
    .setTitle("🛠️ Yetkili Paneli")
    .setDescription(
      [
        "Bot üzerindeki yetkili işlemleri buradan yapılır. Her işlem log kanalına kaydedilir.",
        "",
        `🪪 **Oyuncu İsim/ID Güncelle** — onaylı oyuncunun oyun içi ismini/ID'sini ve takma adını değiştirir *(yetki: ${PERMISSIONS["oyuncu-duzenle"].label})*`,
        "🔑 **Yetki Yönet** — bir kişiye bot yetkilerini verir/alır *(yalnızca ana yönetici)*",
        "📋 **Yetkili Listesi** — kimde hangi yetki var *(yalnızca ana yönetici)*",
        "",
        "Yetkisi olmayan kişi butona bastığında **Yetki yok** görür.",
      ].join("\n"),
    )
    .setFooter({ text: "TPL Lig Botu" });

  const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(YETKILI_IDS.player).setLabel("Oyuncu İsim/ID Güncelle").setEmoji("🪪").setStyle(ButtonStyle.Primary),
  );
  const admin = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(YETKILI_IDS.manage).setLabel("Yetki Yönet").setEmoji("🔑").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.list).setLabel("Yetkili Listesi").setEmoji("📋").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [actions, admin] };
}

/** Oyuncu isim/ID formu: oyuncu seç; isim ve ID isteğe bağlı (boş bırakılan değişmez, en az biri dolu olmalı). */
export function buildPlayerModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(YETKILI_IDS.playerForm)
    .setTitle("Oyuncu İsim/ID Güncelle")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyuncu")
        .setDescription("Onaylı kaydı olan oyuncu.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(YETKILI_FIELDS.player).setMinValues(1).setMaxValues(1)),
      new LabelBuilder()
        .setLabel("Yeni oyun içi isim")
        .setDescription("Boş bırakırsan isim değişmez.")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(YETKILI_FIELDS.name)
            .setStyle(TextInputStyle.Short)
            .setMaxLength(GAME_NAME_MAX)
            .setRequired(false),
        ),
      new LabelBuilder()
        .setLabel("Yeni oyun içi ID")
        .setDescription("Boş bırakırsan ID değişmez. Örnek: #c48f57")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(YETKILI_FIELDS.id)
            .setStyle(TextInputStyle.Short)
            .setMaxLength(13)
            .setPlaceholder("#c48f57")
            .setRequired(false),
        ),
    );
}

/** Yetki formu: kişi seç + yetkileri işaretle. İşaretlenen küme kişinin tüm bot yetkileri olur; hiçbiri işaretlenmezse hepsi alınır. */
export function buildPermissionModal(): ModalBuilder {
  const select = new StringSelectMenuBuilder()
    .setCustomId(YETKILI_FIELDS.permissions)
    .setPlaceholder("Yetki seç (hiçbirini seçmezsen hepsi alınır)")
    .setMinValues(0)
    .setMaxValues(PERMISSION_KEYS.length)
    .setRequired(false)
    .addOptions(
      PERMISSION_KEYS.map((key) =>
        new StringSelectMenuOptionBuilder().setValue(key).setLabel(PERMISSIONS[key].label).setEmoji(PERMISSIONS[key].emoji),
      ),
    );

  return new ModalBuilder()
    .setCustomId(YETKILI_IDS.manageForm)
    .setTitle("Yetki Yönet")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Kişi")
        .setDescription("Yetkileri düzenlenecek yetkili.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(YETKILI_FIELDS.user).setMinValues(1).setMaxValues(1)),
      new LabelBuilder()
        .setLabel("Yetkiler")
        .setDescription("Kişide olacak yetkilerin tamamını işaretle.")
        .setStringSelectMenuComponent(select),
    );
}
