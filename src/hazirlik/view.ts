import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  channelMention,
  roleMention,
  userMention,
} from "discord.js";
import { TEAM_NAME_MAX, type ScrimMatch, type ScrimSearch } from "../db/hazirlik.ts";
import { UI_COLORS } from "../discord/ui.ts";

export const HZ_IDS = {
  search: "hz:ara",
  setup: "hz:kur",
  searchForm: "hz:araform",
  role: "hz:rol",
  stop: (searchId: number) => `hz:durdur:${searchId}`,
  password: (matchId: number) => `hz:sifre:${matchId}`,
  finish: (matchId: number) => `hz:bitti:${matchId}`,
} as const;

export const HZ_FIELDS = { team: "takim" } as const;

const FOOTER = "TYL Lig Botu · Hazırlık Maçı";

export const SEARCH_TTL_MIN = 60;

export const MATCH_TTL_HOURS = 3;

export const THREAD_DELETE_MS = 10_000;

export function hzRoomName(matchId: number): string {
  return `TYL HZ #${matchId}`;
}

export const PANEL_RULES: readonly string[] = [
  "Rakip Ara → takımının adını yaz · TYL HZ rolündekiler etiketlenir",
  "Başka bir takım da arayınca eşleşirsiniz · etiket kanala, sohbete ve DM'e gelir",
  "Alt başlık açılır · 2 haneli oda şifresi yalnızca DM'den gelir",
  `Puan ve sonuç yok, yalnızca rakip bulmak için · eşleşmeyen arama ${SEARCH_TTL_MIN} dk sonra düşer`,
];

export const SEARCH_RULES: readonly string[] = [
  "Panelden Rakip Ara → kendi takımının adını yaz, hemen eşleşirsiniz",
  `Eşleşme olmazsa arama ${SEARCH_TTL_MIN} dk sonra kendiliğinden kapanır`,
];

export const MATCH_RULES: readonly string[] = [
  "Odayı oda kurucu açar · şifre iki tarafa da DM'den gönderildi",
  "DM gelmediyse alt başlıktaki Şifreyi Göster butonuna bas",
  "Puan ve sonuç yok · maç bitince alt başlıkta Maç Bitti'ye bas",
];

export function buildPanelButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(HZ_IDS.search).setLabel("Rakip Ara").setEmoji("🔎").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(HZ_IDS.role).setLabel("TYL HZ Bildirimi Al / Bırak").setEmoji("🔔").setStyle(ButtonStyle.Secondary),
  );
}

export function buildPanelEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🤝 Hazırlık Maçı")
    .setDescription(PANEL_RULES.map((l) => `• ${l}`).join("\n"))
    .setFooter({ text: FOOTER });
}

export function buildSearchModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(HZ_IDS.searchForm)
    .setTitle("Hazırlık Maçı · Rakip Ara")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Takım adı")
        .setDescription("Rakibin ve kanal bu adı görür.")
        .setTextInputComponent(new TextInputBuilder().setCustomId(HZ_FIELDS.team).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(TEAM_NAME_MAX).setRequired(true)),
    );
}

export function buildStopRow(searchId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(HZ_IDS.stop(searchId)).setLabel("Aramayı Durdur").setEmoji("✋").setStyle(ButtonStyle.Secondary),
  );
}

export function searchContent(s: ScrimSearch, roleId: string | null): string {
  return `${roleId ? `${roleMention(roleId)} · ` : ""}🔎 **${s.teamName}** rakip arıyor · ${userMention(s.userId)}`;
}

export function buildSearchEmbed(s: ScrimSearch): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle(`🔎 ${s.teamName} rakip arıyor`)
    .setDescription(SEARCH_RULES.map((l) => `• ${l}`).join("\n"))
    .setFooter({ text: FOOTER });
}

export function matchContent(m: ScrimMatch): string {
  return `🤝 **${m.host.teamName}** ${userMention(m.host.userId)} 🆚 **${m.guest.teamName}** ${userMention(m.guest.userId)}`;
}

export function chatContent(m: ScrimMatch, threadId: string | null): string {
  return [
    `🤝 **Hazırlık maçı eşleşti!** **${m.host.teamName}** ${userMention(m.host.userId)} 🆚 **${m.guest.teamName}** ${userMention(m.guest.userId)}`,
    `Oda: **${hzRoomName(m.id)}** · şifre DM'den gönderildi${threadId ? ` · konu: ${channelMention(threadId)}` : ""}`,
  ].join("\n");
}

export function buildMatchEmbed(m: ScrimMatch): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🤝 ${m.host.teamName} vs ${m.guest.teamName}`)
    .addFields(
      { name: "Oda kurucu", value: `${m.host.teamName} · ${userMention(m.host.userId)}`, inline: true },
      { name: "Rakip", value: `${m.guest.teamName} · ${userMention(m.guest.userId)}`, inline: true },
      { name: "Oda", value: `**${hzRoomName(m.id)}** · şifre DM'de`, inline: false },
    )
    .setDescription(MATCH_RULES.map((l) => `• ${l}`).join("\n"))
    .setFooter({ text: FOOTER });
}

export function buildMatchButtons(matchId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(HZ_IDS.password(matchId)).setLabel("Şifreyi Göster").setEmoji("🔑").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(HZ_IDS.finish(matchId)).setLabel("Maç Bitti").setEmoji("🏁").setStyle(ButtonStyle.Secondary),
  );
}

export function buildDmEmbed(m: ScrimMatch, forUserId: string, threadId: string | null): EmbedBuilder {
  const mine = m.host.userId === forUserId ? m.host : m.guest;
  const other = mine === m.host ? m.guest : m.host;
  const host = mine === m.host ? "Odayı **sen** kuruyorsun." : `Odayı **${m.host.teamName}** (${userMention(m.host.userId)}) kuruyor.`;
  return new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle("🤝 Hazırlık maçın eşleşti")
    .setDescription(
      [
        `**${mine.teamName}** 🆚 **${other.teamName}** (${userMention(other.userId)})`,
        host,
        `Oda adı: **${hzRoomName(m.id)}**`,
        `Şifre: **${m.password}**`,
        threadId ? `Konu: ${channelMention(threadId)}` : "",
        "-# Şifreyi sohbete yazma; yalnızca rakibinle paylaş.",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .setFooter({ text: FOOTER });
}

export function threadName(m: ScrimMatch): string {
  return `HZ #${m.id} · ${m.host.teamName} vs ${m.guest.teamName}`.slice(0, 100);
}

