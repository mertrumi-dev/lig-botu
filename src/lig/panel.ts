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
import type { League, LeagueStatus } from "../db/leagues.ts";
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
} as const;

export const LIG_FIELDS = { name: "ad", count: "sayi", teams: "takimlar", fixture: "fikstur", standings: "puan" } as const;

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
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`🏆 Sezon ${seasonNumber} — Ligler`)
    .setDescription(
      [
        lines.length > 0 ? lines.join("\n") : "— henüz lig yok",
        "",
        "➕ **Lig Oluştur** ile yeni lig kur; aşağıdaki listeden bir lig seçerek düzenle ya da başlat.",
      ].join("\n"),
    );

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
  const embed = new EmbedBuilder()
    .setColor(LEAGUE_COLOR)
    .setTitle(`🏆 ${league.name}`)
    .setDescription(
      [
        `**Durum:** ${STATUS_LABEL[league.status]}`,
        `**Takım:** ${teams.length}/${league.teamCount}`,
        `**Fikstür kanalı:** ${channelMention(league.fixtureChannelId)} · **Puan durumu kanalı:** ${channelMention(league.standingsChannelId)}`,
        `**Haklar:** her takım devre başına ${FORFEIT_RIGHTS_PER_HALF} hükmen, ${POSTPONE_RIGHTS_PER_HALF} erteleme`,
      ].join("\n"),
    )
    .setFooter({ text: "TPL Lig Botu" })
    .setTimestamp();
  for (const t of teams.slice(0, 25)) {
    embed.addFields({ name: t.name, value: `${t.roleId ? `${roleMention(t.roleId)}\n` : ""}${rosterCompact(t.roster)}` });
  }
  return embed;
}

export function buildLeagueCardButtons(league: League): ActionRowBuilder<ButtonBuilder>[] {
  if (league.status !== "waiting") return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(LIG_IDS.edit(league.id)).setLabel("Düzenle").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(LIG_IDS.start(league.id)).setLabel("Ligi Başlat").setEmoji("▶️").setStyle(ButtonStyle.Success),
    ),
  ];
}
