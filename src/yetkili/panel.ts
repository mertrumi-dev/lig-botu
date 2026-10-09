// Yetkili panelinin görünümü (embed + butonlar) ve formları. Tek yerde üretilir.
// customId'ler: yetkili:yetki | yetkili:yetkiform | yetkili:liste | yetkili:oyuncu | yetkili:oyuncuform
//               yetkili:takim | yetkili:takimsec | yetkili:takimform:<id> | yetkili:kanal | yetkili:kanal:<grup> | yetkili:kanalform:<grup>
//               yetkili:takimad | yetkili:takimadsec | yetkili:takimadform:<id> (takım adı / logo değişikliği)

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} from "discord.js";
import type { GuildSettings } from "../db/settings.ts";
import { UI_COLORS } from "../discord/ui.ts";
import type { RosterEntry, TeamApplication, TeamStatus } from "../db/teams.ts";
import { POSITIONS, POSITION_KEYS } from "../kayit/positions.ts";
import { KAYIT_IDS } from "../kayit/staffMessage.ts";
import { GAME_NAME_MAX } from "../kayit/validation.ts";
import { LOGO_MAX_BYTES, PLAYERS_MAX, PLAYERS_MIN, TEAM_NAME_MAX, TEAM_NAME_MIN } from "../takim/validation.ts";
import { LIG_IDS } from "../lig/panel.ts";
import { KUPA_IDS } from "../kupa/panel.ts";
import { TRANSFER_IDS } from "../transfer/view.ts";
import { ELO_IDS } from "../elo/view.ts";
import { CHANNEL_GROUPS, channelSettingsOf, visibleChannelGroups, type ChannelGroup } from "./channels.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import { HZ_IDS } from "../hazirlik/view.ts";
import { TV_IDS } from "../turnuva/view.ts";
import { KAYITSIL_IDS } from "../discord/components/kayitsil.ts";
import { PERMISSIONS, PERMISSION_KEYS } from "./permissions.ts";

export const YETKILI_IDS = {
  manage: "yetkili:yetki",
  manageForm: "yetkili:yetkiform",
  list: "yetkili:liste",
  player: "yetkili:oyuncu",
  playerForm: "yetkili:oyuncuform",
  team: "yetkili:takim",
  teamSelect: "yetkili:takimsec",
  teamForm: (appId: number) => `yetkili:takimform:${appId}`,
  teamIdentity: "yetkili:takimad",
  teamIdentitySelect: "yetkili:takimadsec",
  teamIdentityForm: (appId: number) => `yetkili:takimadform:${appId}`,
  channels: "yetkili:kanal",
  channelsGroup: (group: ChannelGroup) => `yetkili:kanal:${group}`,
  channelsForm: (group: ChannelGroup) => `yetkili:kanalform:${group}`,
  rules: "yetkili:kurallar",
} as const;

export const YETKILI_FIELDS = {
  user: "kisi",
  permissions: "yetkiler",
  player: "oyuncu",
  name: "isim",
  id: "id",
  position: "mevki",
  c1: "c1",
  c2: "c2",
  players: "oyuncular",
  teamName: "takimad",
  teamLogo: "takimlogo",
} as const;

/** Discord'un bir seçim listesinde gösterebildiği en fazla seçenek. */
export const TEAM_PICKER_MAX = 25;

const PANEL_COLOR = UI_COLORS.info;

export function buildYetkiliPanel(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const embed = new EmbedBuilder()
    .setColor(PANEL_COLOR)
    .setTitle("🛠️ Yetkili Paneli")
    .setDescription(
      [
        "Bot üzerindeki yetkili işlemleri buradan yapılır. Her işlem log kanalına kaydedilir.",
        "",
        `📝 **Manuel Kayıt** — formu gönderemeyen oyuncuyu (profil ekran görüntüsünü size iletir) doğrudan onaylı kaydeder; rol, takma ad ve ID kartı verilir *(yetki: ${PERMISSIONS["oyuncu-duzenle"].label})*`,
        `🗑️ **Kayıt Sil** — oyuncuyu veritabanından çıkarır (rol ve ID kartı kalkar, eski istatistikler durur); takımdaki oyuncu önce feshedilir *(yetki: ${PERMISSIONS["oyuncu-duzenle"].label})*`,
        `🪪 **Oyuncu İsim/ID Güncelle** — onaylı oyuncunun oyun içi ismini/ID'sini/mevkisini ve takma adını değiştirir *(yetki: ${PERMISSIONS["oyuncu-duzenle"].label})*`,
        `👥 **Takım Kadrosu Düzenle** — mevcut sezondaki bir takımın C1/C2/oyuncularını değiştirir *(yetki: ${PERMISSIONS["takim-duzenle"].label})*`,
        `🏷️ **Takım Adı / Logo** — takımın adını ve/veya logosunu değiştirir; rol adı/ikonu güncellenir, onaylı takımda duyuru kanalına duyurulur *(yetki: ${PERMISSIONS["takim-duzenle"].label})*`,
        "🔑 **Yetki Yönet** — bir kişiye bot yetkilerini verir/alır *(yalnızca ana yönetici)*",
        "📋 **Yetkili Listesi** — kimde hangi yetki var *(yalnızca ana yönetici)*",
        ELO_RANKED_ACTIVE
          ? "📡 **Kanal Ayarla** — sunucu geneli kanallar: Genel (yetkili, log, ID, kurallar), ELO (kuyruk, maç, sonuç, liderlik), Ranked (lobi, maç, sonuç, liderlik) ve Hazırlık Maçı (kanal, sohbet) *(yalnızca ana yönetici)*. Maç, krallık, duyuru ve transfer kanalları her ligin kendi kartında (**Kanallar**)."
          : "📡 **Kanal Ayarla** — sunucu geneli kanallar: Genel (yetkili, log, ID, kurallar) ve Hazırlık Maçı (kanal, sohbet) *(yalnızca ana yönetici)*. Maç, krallık, duyuru ve transfer kanalları her ligin kendi kartında (**Kanallar**).",
        "🏆 **Lig Ayarla** — lig oluştur, takımlarını düzenle, kanallarını ayarla, ligi başlat, kapat/arşivle *(yalnızca ana yönetici)*",
        "🏆 **Kupa Ayarla** — UCL / UEL / UKL: takımları (hangi ligden), grupları, gruptan çıkanları ve kupanın kanallarını ayarla, kura çek, başlat; maçlar ligdeki gibi kaptan bildirimiyle *(kurulum yalnızca ana yönetici)*",
        "📜 **Kural Kartı** — kurallar kanalındaki sabit kural kartını atar/yeniler *(yalnızca ana yönetici)*",
        `🛠️ **Zorunlu Transfer / Zorunlu Fesih** — sezon içinde de: oyuncuyu bir takıma zorla geçirir (takımı varsa önce feshedilir) ya da takımından çıkarır; transfer/fesih kanalına yansır *(yetki: ${PERMISSIONS["takim-duzenle"].label})*`,
        "⚔️ **1v1 Turnuva** — turnuva oluştur (ad + başvuru / fikstür / maç kanalı), başvuruları kapat, kura çek; tek eleme, maçlar alt başlıkta *(yalnızca ana yönetici)*",
        "🤝 **Hazırlık Panelini Kur** — hazırlık maçı kanalına Rakip Ara panelini atar/yeniler; TYL HZ rolü `/ayar hazirlik-rol` *(yalnızca ana yönetici)*",
        ...(ELO_RANKED_ACTIVE
          ? [
              "⚡ **ELO:** **ELO Panellerini Kur** — ELO kuyruk mesajı ve ELO liderlik tablosu *(yalnızca ana yönetici)* · **ELO Ceza** — puan / kuyruk yasağı *(yetkili)* · **ELO Sezonunu Sıfırla** *(yalnızca ana yönetici)*",
              "🎯 **Ranked (puan ELO ile ortak):** **Ranked Panellerini Kur** — lobi paneli ve Ranked liderlik tablosu *(yalnızca ana yönetici)* · **Ranked Ceza** — puan / lobi yasağı *(yetkili)* · **Ranked Sezonunu Sıfırla** *(yalnızca ana yönetici)*",
            ]
          : ["-# ELO ve Ranked bu sezon kapalı."]),
        "",
        "Yetkisi olmayan kişi butona bastığında **Yetki yok** görür.",
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu" });

  const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(YETKILI_IDS.player).setLabel("Oyuncu İsim/ID Güncelle").setEmoji("🪪").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.team).setLabel("Takım Kadrosu Düzenle").setEmoji("👥").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.teamIdentity).setLabel("Takım Adı / Logo").setEmoji("🏷️").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(LIG_IDS.panel).setLabel("Lig Ayarla").setEmoji("🏆").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(KUPA_IDS.panel).setLabel("Kupa Ayarla").setEmoji("🏆").setStyle(ButtonStyle.Primary),
  );
  const admin = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(YETKILI_IDS.manage).setLabel("Yetki Yönet").setEmoji("🔑").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.list).setLabel("Yetkili Listesi").setEmoji("📋").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.channels).setLabel("Kanal Ayarla").setEmoji("📡").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(YETKILI_IDS.rules).setLabel("Kural Kartı").setEmoji("📜").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(KAYITSIL_IDS.open).setLabel("Kayıt Sil").setEmoji("🗑️").setStyle(ButtonStyle.Danger),
  );
  const transfer = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KAYIT_IDS.manual).setLabel("Manuel Kayıt").setEmoji("📝").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(TRANSFER_IDS.forced).setLabel("Zorunlu Transfer").setEmoji("🛠️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(TRANSFER_IDS.forcedRelease).setLabel("Zorunlu Fesih").setEmoji("📤").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(HZ_IDS.setup).setLabel("Hazırlık Panelini Kur").setEmoji("🤝").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(TV_IDS.panel).setLabel("1v1 Turnuva").setEmoji("⚔️").setStyle(ButtonStyle.Primary),
  );
  const elo = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.setup("elo")).setLabel("ELO Panellerini Kur").setEmoji("⚡").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.penalty("elo")).setLabel("ELO Ceza").setEmoji("⚠️").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(ELO_IDS.reset("elo")).setLabel("ELO Sezonunu Sıfırla").setEmoji("🔄").setStyle(ButtonStyle.Secondary),
  );
  // Ranked ayrı sistem: kendi kurulum / ceza / sezon butonları.
  const ranked = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.setup("ranked")).setLabel("Ranked Panellerini Kur").setEmoji("🎯").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.penalty("ranked")).setLabel("Ranked Ceza").setEmoji("⚠️").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(ELO_IDS.reset("ranked")).setLabel("Ranked Sezonunu Sıfırla").setEmoji("🔄").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: ELO_RANKED_ACTIVE ? [actions, admin, transfer, elo, ranked] : [actions, admin, transfer] };
}

/** Oyuncu isim/ID/mevki formu: oyuncu seç; alanlar isteğe bağlı (boş bırakılan değişmez, en az biri dolu olmalı). */
export function buildPlayerModal(): ModalBuilder {
  const position = new StringSelectMenuBuilder()
    .setCustomId(YETKILI_FIELDS.position)
    .setPlaceholder("Değiştirmeyeceksen boş bırak")
    .setMinValues(0)
    .setMaxValues(1)
    // Modal içindeki seçim menüsü varsayılan olarak zorunludur; zorunlu + en az 0 seçim Discord'da formu açılmaz yapar.
    .setRequired(false)
    .addOptions(POSITION_KEYS.map((p) => new StringSelectMenuOptionBuilder().setValue(p).setLabel(`${POSITIONS[p].short} — ${POSITIONS[p].label}`)));
  return new ModalBuilder()
    .setCustomId(YETKILI_IDS.playerForm)
    .setTitle("Oyuncu İsim/ID/Mevki Güncelle")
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
      new LabelBuilder().setLabel("Mevki").setDescription("Boş bırakırsan mevki değişmez.").setStringSelectMenuComponent(position),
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

export interface TeamChoice {
  readonly id: number;
  readonly name: string;
  readonly status: TeamStatus;
  readonly size: number;
}

const STATUS_LABEL: Record<TeamStatus, string> = { pending: "Bekliyor", approved: "Onaylı", rejected: "Reddedildi" };

export type TeamPickerPurpose = "roster" | "identity";

/** Takım seçici (kişiye özel mesaj): mevcut sezonun aktif takımları. 25'ten fazlası listeye sığmaz; uyarı gösterilir. */
export function buildTeamPicker(
  seasonNumber: number,
  teams: readonly TeamChoice[],
  purpose: TeamPickerPurpose = "roster",
): { embeds: EmbedBuilder[]; components: ActionRowBuilder<StringSelectMenuBuilder>[] } {
  const shown = teams.slice(0, TEAM_PICKER_MAX);
  const select = new StringSelectMenuBuilder()
    .setCustomId(purpose === "identity" ? YETKILI_IDS.teamIdentitySelect : YETKILI_IDS.teamSelect)
    .setPlaceholder("Düzenlenecek takımı seç")
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      shown.map((t) =>
        new StringSelectMenuOptionBuilder()
          .setValue(String(t.id))
          .setLabel(t.name.slice(0, 100))
          .setDescription(`${STATUS_LABEL[t.status]} · ${t.size} kişi`),
      ),
    );
  const embed = new EmbedBuilder()
    .setColor(PANEL_COLOR)
    .setTitle(purpose === "identity" ? `🏷️ Sezon ${seasonNumber} — Takım Adı / Logo` : `👥 Sezon ${seasonNumber} — Kadro Düzenle`)
    .setDescription(
      teams.length > TEAM_PICKER_MAX
        ? `Takımı seç. ⚠️ ${teams.length} takım var; liste yalnızca ilk ${TEAM_PICKER_MAX} takımı gösterebiliyor.`
        : purpose === "identity"
          ? "Takımı seç; formda yeni ad ve isteğe bağlı yeni logo girilir."
          : "Takımı seç; mevcut kadro formda dolu gelir.",
    )
    .setFooter({ text: "TYL Lig Botu" });
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

/** Kadro formu: C1, C2 ve oyuncular mevcut kadroyla dolu gelir. Ad/logo burada değişmez. */
export function buildRosterModal(appId: number, teamName: string, roster: readonly RosterEntry[]): ModalBuilder {
  const ids = (role: RosterEntry["role"]) => roster.filter((m) => m.role === role).map((m) => m.discordUserId);
  const c1 = new UserSelectMenuBuilder().setCustomId(YETKILI_FIELDS.c1).setMinValues(1).setMaxValues(1);
  if (ids("c1").length) c1.setDefaultUsers(...ids("c1"));
  const c2 = new UserSelectMenuBuilder().setCustomId(YETKILI_FIELDS.c2).setMinValues(1).setMaxValues(1);
  if (ids("c2").length) c2.setDefaultUsers(...ids("c2"));
  const players = new UserSelectMenuBuilder().setCustomId(YETKILI_FIELDS.players).setMinValues(PLAYERS_MIN).setMaxValues(PLAYERS_MAX);
  if (ids("player").length) players.setDefaultUsers(...ids("player"));

  return new ModalBuilder()
    .setCustomId(YETKILI_IDS.teamForm(appId))
    .setTitle(`Kadro — ${teamName}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("C1 Kaptan").setUserSelectMenuComponent(c1),
      new LabelBuilder().setLabel("C2 Kaptan").setUserSelectMenuComponent(c2),
      new LabelBuilder()
        .setLabel("Oyuncular")
        .setDescription(`Kaptanlar hariç ${PLAYERS_MIN}-${PLAYERS_MAX} oyuncu. Herkes veritabanında olmalı; bir oyuncu tek takımda.`)
        .setUserSelectMenuComponent(players),
    );
}

/** Takım adı / logo formu: ad mevcut değerle dolu gelir; logo isteğe bağlı (boşsa mevcut logo kalır). */
export function buildTeamIdentityModal(app: TeamApplication): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(YETKILI_IDS.teamIdentityForm(app.id))
    .setTitle(`Ad / Logo — ${app.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Takım adı")
        .setDescription(`${TEAM_NAME_MIN}-${TEAM_NAME_MAX} karakter; sezonda tekil.`)
        .setTextInputComponent(new TextInputBuilder().setCustomId(YETKILI_FIELDS.teamName).setStyle(TextInputStyle.Short).setMinLength(TEAM_NAME_MIN).setMaxLength(TEAM_NAME_MAX).setValue(app.name).setRequired(true)),
      new LabelBuilder()
        .setLabel("Yeni logo (isteğe bağlı)")
        .setDescription(`Boş bırakırsan mevcut logo kalır. PNG/JPG, en fazla ${LOGO_MAX_BYTES / 1024} KB; rol ikonu ve sonuç emojisi yenilenir.`)
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(YETKILI_FIELDS.teamLogo).setMinValues(0).setMaxValues(1).setRequired(false)),
    );
}

/** Kanal Ayarla: önce grup seçilir (bir form en fazla 5 alan alır). */
export function buildChannelGroupChooser(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const groups = visibleChannelGroups().map((g) => [g, CHANNEL_GROUPS[g]] as [ChannelGroup, { label: string; description: string }]);
  const embed = new EmbedBuilder()
    .setColor(PANEL_COLOR)
    .setTitle("📡 Kanal Ayarla")
    .setDescription([...groups.map(([, g]) => `**${g.label}** — ${g.description}`), "", "Lige özel kanallar (maç, krallık, duyuru, transfer): lig kartı → **Kanallar**."].join("\n"))
    .setFooter({ text: "TYL Lig Botu" });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...groups.map(([key, g]) => new ButtonBuilder().setCustomId(YETKILI_IDS.channelsGroup(key)).setLabel(g.label).setStyle(ButtonStyle.Primary)),
  );
  return { embeds: [embed], components: [row] };
}

/** Sunucu geneli kanal ayarları formu (grup): her ayar için kanal seçici; mevcut kanal seçili gelir; isteğe bağlılar boş bırakılabilir. */
export function buildChannelsModal(settings: GuildSettings, group: ChannelGroup): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(YETKILI_IDS.channelsForm(group)).setTitle(`Kanal Ayarla — ${CHANNEL_GROUPS[group].label}`.slice(0, 45));
  for (const s of channelSettingsOf(group)) {
    const select = new ChannelSelectMenuBuilder()
      .setCustomId(s.key)
      .setChannelTypes(ChannelType.GuildText)
      .setMinValues(1)
      .setMaxValues(1);
    const current = settings[s.key];
    if (current) select.setDefaultChannels(current);
    if (s.optional) select.setRequired(false);
    modal.addLabelComponents(new LabelBuilder().setLabel(s.label).setDescription(s.description).setChannelSelectMenuComponent(select));
  }
  return modal;
}
