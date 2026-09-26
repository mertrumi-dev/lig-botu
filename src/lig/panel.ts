// Lig yönetimi görünümleri: lig listesi (yönetim mesajı), lig formu, lig kartı. Tek yerde üretilir.
// customId'ler: lig:panel | lig:olustur | lig:olusturform | lig:sec | lig:duzenle:<id> | lig:duzenleform:<id>
//               lig:baslat:<id> | lig:baslatonay:<id>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  channelMention,
  roleMention,
} from "discord.js";
import type { League, LeagueStatus, SlotStatus } from "../db/leagues.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { LEAGUE_CHANNEL_GROUPS, LEAGUE_CHANNEL_SETTINGS, leagueChannelsOf, type LeagueChannelGroup } from "./channels.ts";
import type { RosterEntry } from "../db/teams.ts";
import {
  FORFEIT_RIGHTS_PER_HALF,
  LEAGUE_NAME_MAX,
  LEAGUE_NAME_MIN,
  LEAGUE_TEAMS_MAX,
  LEAGUE_TEAMS_MIN,
  POSTPONE_RIGHTS_PER_HALF,
} from "./validation.ts";

export const LIG_IDS = {
  panel: "lig:panel",
  create: "lig:olustur",
  createForm: "lig:olusturform",
  select: "lig:sec",
  edit: (id: number) => `lig:duzenle:${id}`,
  editForm: (id: number) => `lig:duzenleform:${id}`,
  start: (id: number) => `lig:baslat:${id}`,
  startConfirm: (id: number) => `lig:baslatonay:${id}`,
  close: (id: number) => `lig:kapat:${id}`,
  closeSelect: (id: number) => `lig:kapatsec:${id}`,
  closeConfirm: (id: number, teamId: number) => `lig:kapatonay:${id}:${teamId}`,
  replace: (id: number) => `lig:gecir:${id}`,
  replaceForm: (id: number) => `lig:gecirform:${id}`,
  /** Hükmen birikimi kartındaki "Yok Say" */
  ignoreAlert: (id: number, teamId: number) => `lig:yoksay:${id}:${teamId}`,
  /** Yetkili araçları (ana yönetici) */
  makeup: (id: number) => `lig:telafi:${id}`,
  makeupConfirm: (id: number) => `lig:telafionay:${id}`,
  settleNow: (id: number) => `lig:sureler:${id}`,
  postNow: (id: number) => `lig:simdiat:${id}`,
  postNowConfirm: (id: number) => `lig:simdiatonay:${id}`,
  kingsNow: (id: number) => `lig:krallik:${id}`,
  finish: (id: number) => `lig:bitir:${id}`,
  finishConfirm: (id: number) => `lig:bitironay:${id}`,
  /** Transfer dönemi (lig kartı) */
  transferOpen: (id: number) => `lig:transferac:${id}`,
  transferClose: (id: number) => `lig:transferkapat:${id}`,
  /** Lige özel kanallar: grup seçici → form */
  channels: (id: number) => `lig:kanal:${id}`,
  channelsGroup: (id: number, group: LeagueChannelGroup) => `lig:kanalgrup:${id}:${group}`,
  channelsForm: (id: number, group: LeagueChannelGroup) => `lig:kanalform:${id}:${group}`,
} as const;

export const LIG_FIELDS = {
  name: "ad", count: "sayi", teams: "takimlar", fixture: "fikstur", standings: "puan",
  closedTeam: "kapanan", newTeam: "yeni",
} as const;

const LEAGUE_COLOR = 0xf1c40f;

export const STATUS_LABEL: Record<LeagueStatus, string> = {
  waiting: "⏳ Bekliyor",
  active: "🟢 Devam ediyor",
  finished: "🏁 Bitti",
};

// ---------------------------------------------------------------- Yönetim mesajı

export interface LeagueSummary {
  readonly league: League;
  readonly teamCount: number;
}

export function buildLeagueManager(
  seasonNumber: number,
  leagues: readonly LeagueSummary[],
): { embeds: EmbedBuilder[]; components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> } {
  const lines = leagues.map(
    ({ league, teamCount }) => `• **${league.name}** — ${STATUS_LABEL[league.status]} · ${teamCount}/${league.teamCount} takım`,
  );
  // Sezonda birden çok lig olabilir (ör. 1. Lig, 2. Lig); bir takım sezonda tek ligde.
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`🏆 Sezon ${seasonNumber} — Ligler`)
    .setDescription(
      [
        lines.length > 0 ? lines.join("\n") : "— henüz lig yok",
        "",
        "➕ **Lig Oluştur** ile yeni lig kur (sezonda birden çok lig olabilir; bir takım tek ligde); aşağıdaki listeden bir lig seçerek düzenle ya da başlat.",
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu" });

  const components: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(LIG_IDS.create).setLabel("Lig Oluştur").setEmoji("➕").setStyle(ButtonStyle.Success),
    ),
  ];
  if (leagues.length > 0) {
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(LIG_IDS.select)
          .setPlaceholder("Lig seç (düzenle / başlat)")
          .addOptions(
            leagues.slice(0, 25).map(({ league, teamCount }) =>
              new StringSelectMenuOptionBuilder()
                .setValue(String(league.id))
                .setLabel(league.name.slice(0, 100))
                .setDescription(`${STATUS_LABEL[league.status]} · ${teamCount} takım`),
            ),
          ),
      ),
    );
  }
  return { embeds: [embed], components };
}

// ---------------------------------------------------------------- Lig formu

export interface TeamOption {
  readonly id: number;
  readonly name: string;
  /** Seçeneğin altında görünen kadro (isimler). */
  readonly rosterNames: readonly string[];
}

export interface LeagueDefaults {
  readonly name?: string;
  readonly teamCount?: number;
  readonly teamIds?: readonly number[];
  readonly fixtureChannelId?: string;
  readonly standingsChannelId?: string;
}

function optionDescription(names: readonly string[]): string {
  const text = names.join(", ");
  return text.length <= 100 ? text : `${text.slice(0, 99)}…`;
}

/** Tek form, 5 alan: ad, takım sayısı, takımlar (kadro açıklamalı), fikstür kanalı, puan durumu kanalı. */
export function buildLeagueModal(customId: string, title: string, teams: readonly TeamOption[], d: LeagueDefaults = {}): ModalBuilder {
  const name = new TextInputBuilder()
    .setCustomId(LIG_FIELDS.name)
    .setStyle(TextInputStyle.Short)
    .setMinLength(LEAGUE_NAME_MIN)
    .setMaxLength(LEAGUE_NAME_MAX)
    .setRequired(true);
  if (d.name) name.setValue(d.name);

  const count = new TextInputBuilder()
    .setCustomId(LIG_FIELDS.count)
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(2)
    .setPlaceholder("örn. 8")
    .setRequired(true);
  if (d.teamCount) count.setValue(String(d.teamCount));

  const shown = teams.slice(0, LEAGUE_TEAMS_MAX);
  const selected = new Set(d.teamIds ?? []);
  const teamSelect = new StringSelectMenuBuilder()
    .setCustomId(LIG_FIELDS.teams)
    .setPlaceholder("Ligde olacak takımları seç")
    .setMinValues(Math.min(LEAGUE_TEAMS_MIN, shown.length))
    .setMaxValues(shown.length)
    .addOptions(
      shown.map((t) =>
        new StringSelectMenuOptionBuilder()
          .setValue(String(t.id))
          .setLabel(t.name.slice(0, 100))
          .setDescription(optionDescription(t.rosterNames) || "kadro yok")
          .setDefault(selected.has(t.id)),
      ),
    );

  const fixture = new ChannelSelectMenuBuilder().setCustomId(LIG_FIELDS.fixture).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
  if (d.fixtureChannelId) fixture.setDefaultChannels(d.fixtureChannelId);
  const standings = new ChannelSelectMenuBuilder().setCustomId(LIG_FIELDS.standings).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
  if (d.standingsChannelId) standings.setDefaultChannels(d.standingsChannelId);

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Lig adı").setTextInputComponent(name),
      new LabelBuilder().setLabel("Takım sayısı").setDescription("Seçilen takım sayısı bununla eşleşmeli.").setTextInputComponent(count),
      new LabelBuilder()
        .setLabel("Takımlar")
        .setDescription(`Onaylı takımlar; her seçeneğin altında kadrosu. En fazla ${LEAGUE_TEAMS_MAX}.`)
        .setStringSelectMenuComponent(teamSelect),
      new LabelBuilder().setLabel("Fikstür kanalı").setDescription("Her gün 02:00'de o haftanın fikstürü buraya atılır.").setChannelSelectMenuComponent(fixture),
      new LabelBuilder().setLabel("Puan durumu kanalı").setDescription("Her gün 02:00'de güncel puan durumu buraya atılır.").setChannelSelectMenuComponent(standings),
    );
}

// ---------------------------------------------------------------- Lig kartı

export interface LeagueTeamView {
  readonly id: number;
  readonly name: string;
  readonly roleId: string | null;
  readonly roster: readonly RosterEntry[];
  /** Slot durumu: aktif, kapalı (yerine takım bekliyor) ya da devredilmiş (kart listesinde gösterilmez) */
  readonly slotStatus: SlotStatus;
  /** Devralınan takımın adı (yerine geçen takım için) */
  readonly replacesName: string | null;
  /** Kapalı takımın yerine geçen takımın adı (devredilmiş satır için) */
  readonly replacedByName: string | null;
}

export function teamLabel(team: { readonly name: string; readonly roleId: string | null }): string {
  return team.roleId ? roleMention(team.roleId) : `**${team.name}**`;
}

function rosterCompact(roster: readonly RosterEntry[]): string {
  const text = roster
    .map((m) => `${m.role === "player" ? "" : `${m.role.toUpperCase()} `}${m.gameName}${m.gameId}`)
    .join(" · ");
  return (text || "— kadro yok").slice(0, 1024);
}

export function buildLeagueCard(league: League, teams: readonly LeagueTeamView[]): EmbedBuilder {
  const shown = teams.filter((t) => t.slotStatus !== "replaced");
  const closed = shown.filter((t) => t.slotStatus === "closed").length;
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`🏆 ${league.name}`)
    .setDescription(
      [
        `**Durum:** ${STATUS_LABEL[league.status]}`,
        `**Takım:** ${shown.length}/${league.teamCount}${closed > 0 ? ` · ⛔ ${closed} kapalı slot (yerine takım bekliyor)` : ""}`,
        `**Fikstür kanalı:** ${channelMention(league.fixtureChannelId)} · **Puan durumu kanalı:** ${channelMention(league.standingsChannelId)}`,
        leagueChannelsLine(league),
        `**Haklar:** her takım devre başına ${FORFEIT_RIGHTS_PER_HALF} hükmen, ${POSTPONE_RIGHTS_PER_HALF} erteleme`,
        `**Transfer dönemi:** ${league.transferOpen ? "🟢 açık" : "🔴 kapalı"}`,
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu" })
    .setTimestamp();
  for (const t of shown.slice(0, 25)) {
    const name = t.slotStatus === "closed" ? `⛔ ${t.name} (kapandı)` : t.replacesName ? `${t.name} (↔ ${t.replacesName} yerine)` : t.name;
    const value = t.slotStatus === "closed"
      ? "Maçları sırası geldikçe hükmen. **Takım Geçir** ile yerine takım alınabilir."
      : `${t.roleId ? `${roleMention(t.roleId)}\n` : ""}${rosterCompact(t.roster)}`;
    embed.addFields({ name, value });
  }
  return embed;
}

/** Kartta lige özel kanallar: ayarlı olanlar etiket, zorunlu eksikler ⚠️. */
function leagueChannelsLine(league: League): string {
  const parts = LEAGUE_CHANNEL_SETTINGS.map((s) => {
    const id = league[s.key];
    const short = s.label.replace(" kanalı", "").replace(" (isteğe bağlı)", "");
    if (id) return `${short}: ${channelMention(id)}`;
    return s.optional ? null : `⚠️ ${short}: —`;
  }).filter((p): p is string => p !== null);
  return `**Lig kanalları:** ${parts.join(" · ")}`;
}

export function buildLeagueCardButtons(league: League, closedSlots = 0): ActionRowBuilder<ButtonBuilder>[] {
  const channels = new ButtonBuilder().setCustomId(LIG_IDS.channels(league.id)).setLabel("Kanallar").setEmoji("📡").setStyle(ButtonStyle.Secondary);
  const transfer = league.transferOpen
    ? new ButtonBuilder().setCustomId(LIG_IDS.transferClose(league.id)).setLabel("Transfer Dönemini Kapat").setEmoji("🔒").setStyle(ButtonStyle.Danger)
    : new ButtonBuilder().setCustomId(LIG_IDS.transferOpen(league.id)).setLabel("Transfer Dönemini Başlat").setEmoji("🔁").setStyle(ButtonStyle.Primary);
  if (league.status === "waiting") {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(LIG_IDS.edit(league.id)).setLabel("Düzenle").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
        channels,
        new ButtonBuilder().setCustomId(LIG_IDS.start(league.id)).setLabel("Ligi Başlat").setEmoji("▶️").setStyle(ButtonStyle.Success),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(transfer),
    ];
  }
  if (league.status === "active") {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        channels,
        new ButtonBuilder().setCustomId(LIG_IDS.close(league.id)).setLabel("Takım Kapat").setEmoji("⛔").setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(LIG_IDS.replace(league.id))
          .setLabel("Takım Geçir")
          .setEmoji("🔁")
          .setStyle(ButtonStyle.Primary)
          .setDisabled(closedSlots === 0),
        new ButtonBuilder().setCustomId(LIG_IDS.makeup(league.id)).setLabel("Telafi Günü").setEmoji("📅").setStyle(ButtonStyle.Secondary),
      ),
      // Yetkili araçları: zamanlayıcıyı elle tetikleme (test ve acil durum)
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(LIG_IDS.settleNow(league.id)).setLabel("Saat Sürelerini Şimdi İşlet").setEmoji("⏱️").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(LIG_IDS.postNow(league.id)).setLabel("Sıradaki Haftayı Şimdi At").setEmoji("⏩").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(LIG_IDS.kingsNow(league.id)).setLabel("Krallığı Yeniden Hesapla").setEmoji("📊").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(LIG_IDS.finish(league.id)).setLabel("Ligi Kapat ve Arşivle").setEmoji("🏁").setStyle(ButtonStyle.Success).setDisabled(league.nextPostAt !== null),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(transfer),
    ];
  }
  return [];
}

// ---------------------------------------------------------------- Lig kanalları

/** Kanallar: önce grup seçilir (bir form en fazla 5 alan alır). */
export function buildLeagueChannelChooser(league: League) {
  const groups = Object.entries(LEAGUE_CHANNEL_GROUPS) as Array<[LeagueChannelGroup, { label: string; description: string }]>;
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`📡 ${league.name} — Kanallar`)
    .setDescription([leagueChannelsLine(league), "", ...groups.map(([, g]) => `**${g.label}** — ${g.description}`)].join("\n"))
    .setFooter({ text: "TYL Lig Botu" });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...groups.map(([key, g]) => new ButtonBuilder().setCustomId(LIG_IDS.channelsGroup(league.id, key)).setLabel(g.label).setStyle(ButtonStyle.Primary)),
  );
  return { embeds: [embed], components: [row] };
}

/** Lig kanalları formu (grup): her ayar için kanal seçici; mevcut kanal seçili gelir; isteğe bağlılar boş bırakılabilir. */
export function buildLeagueChannelsModal(league: League, group: LeagueChannelGroup): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(LIG_IDS.channelsForm(league.id, group)).setTitle(`${league.name} — ${LEAGUE_CHANNEL_GROUPS[group].label}`.slice(0, 45));
  for (const s of leagueChannelsOf(group)) {
    const select = new ChannelSelectMenuBuilder().setCustomId(s.key).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
    const current = league[s.key];
    if (current) select.setDefaultChannels(current);
    if (s.optional) select.setRequired(false);
    modal.addLabelComponents(new LabelBuilder().setLabel(s.label).setDescription(s.description).setChannelSelectMenuComponent(select));
  }
  return modal;
}

// ---------------------------------------------------------------- Takım kapat / geçir

/** Kapatılacak takımı seçtiren mesaj (kişiye özel). */
export function buildCloseTeamSelect(league: League, teams: readonly LeagueTeamView[]) {
  const active = teams.filter((t) => t.slotStatus === "active").slice(0, 25);
  const select = new StringSelectMenuBuilder()
    .setCustomId(LIG_IDS.closeSelect(league.id))
    .setPlaceholder("Kapatılacak takımı seç")
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(active.map((t) => new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100))));
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`⛔ ${league.name} — Takım Kapat`)
    .setDescription("Kapatılan takımın sırası gelmiş ve oynanmamış maçları hemen, sonraki haftalardaki maçları sırası geldikçe **hükmen** olur (rakip 3-0). Yerine takım geçirilirse o takım kalan maçları ve puanı devralır.")
    .setFooter({ text: "TYL Lig Botu" });
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

/** Kapatma onayı. */
export function buildCloseConfirm(league: League, team: { readonly id: number; readonly name: string }, dueForfeits: number) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle(`${team.name} kapatılsın mı?`)
    .setDescription(
      [
        `**${league.name}** liginde slot boşalır; yerine takım geçene kadar maçları hükmen olur.`,
        dueForfeits > 0 ? `Şu an sırası gelmiş **${dueForfeits} maç** hemen hükmen yazılacak.` : "Şu an sırası gelmiş bekleyen maçı yok.",
        "Kaptanlarına (C1/C2) sonraki sezon kaptanlık yasağı uygulanır. Bu işlem geri alınamaz.",
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu" });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(LIG_IDS.closeConfirm(league.id, team.id)).setLabel("Evet, takımı kapat").setEmoji("⛔").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

/** Takım geçirme formu: kapalı slot + havuzdan yeni takım. */
export function buildReplaceModal(league: League, closedTeams: readonly LeagueTeamView[], pool: readonly TeamOption[]): ModalBuilder {
  const closedSelect = new StringSelectMenuBuilder()
    .setCustomId(LIG_FIELDS.closedTeam)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(closedTeams.slice(0, 25).map((t) => new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100))));
  const newSelect = new StringSelectMenuBuilder()
    .setCustomId(LIG_FIELDS.newTeam)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      pool.slice(0, 25).map((t) =>
        new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100)).setDescription(optionDescription(t.rosterNames) || "kadro yok"),
      ),
    );
  return new ModalBuilder()
    .setCustomId(LIG_IDS.replaceForm(league.id))
    .setTitle(`Takım Geçir — ${league.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Kapanan takım").setDescription("Yerine takım geçirilecek slot.").setStringSelectMenuComponent(closedSelect),
      new LabelBuilder().setLabel("Yeni takım").setDescription("Sezonun onaylı, ligde olmayan takımları. Kalan maçları ve puanı devralır.").setStringSelectMenuComponent(newSelect),
    );
}
