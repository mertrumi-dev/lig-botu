// Yetkili panelinin görünümü (embed + butonlar) ve formları. Tek yerde üretilir.
// customId'ler: yetkili:yetki | yetkili:yetkiform | yetkili:liste

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  UserSelectMenuBuilder,
} from "discord.js";
import { PERMISSIONS, PERMISSION_KEYS } from "./permissions.ts";

export const YETKILI_IDS = {
  manage: "yetkili:yetki",
  manageForm: "yetkili:yetkiform",
  list: "yetkili:liste",
} as const;

export const YETKILI_FIELDS = { user: "kisi", permissions: "yetkiler" } as const;

const PANEL_COLOR = 0x5865f2;

export function buildYetkiliPanel(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const embed = new EmbedBuilder()
    .setColor(PANEL_COLOR)
    .setTitle("🛠️ Yetkili Paneli")
    .setDescription(
      [
        "Bot üzerindeki yetkili işlemleri buradan yapılır. Her işlem log kanalına kaydedilir.",
        "",
        "🔑 **Yetki Yönet** — bir kişiye bot yetkilerini verir/alır *(yalnızca ana yönetici)*",
        "📋 **Yetkili Listesi** — kimde hangi yetki var *(yalnızca ana yönetici)*",
        "",
        "Yetkisi olmayan kişi butona bastığında **Yetki yok** görür.",
      ].join("\n"),
    )
    .setFooter({ text: "TPL Lig Botu" });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(YETKILI_IDS.manage).setLabel("Yetki Yönet").setEmoji("🔑").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.list).setLabel("Yetkili Listesi").setEmoji("📋").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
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
