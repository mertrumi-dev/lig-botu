// Fikstür ve puan durumu kartları. Takımlar rolüyle (varsa) gösterilir; puan tablosu hizalı kod bloğudur.

import { EmbedBuilder, TimestampStyles, roleMention, time } from "discord.js";
import type { League } from "../db/leagues.ts";
import type { Match } from "../db/matches.ts";
import { byeTeams, roundsPerHalf, totalRounds } from "./fixture.ts";
import type { StandingRow } from "./standings.ts";

export interface TeamInfo {
  readonly name: string;
  readonly roleId: string | null;
}
export type TeamMap = ReadonlyMap<number, TeamInfo>;

const FIXTURE_COLOR = 0x5865f2;
const STANDINGS_COLOR = 0xf1c40f;
const FOOTER = "TPL Lig Botu";
const EMBED_SAFE_CHARS = 5500; // Discord sınırı 6000; pay bırakıyoruz
const FIELDS_MAX = 25;

function team(teams: TeamMap, id: number): string {
  const t = teams.get(id);
  if (!t) return `#${id}`;
  return t.roleId ? roleMention(t.roleId) : `**${t.name}**`;
}

function matchLine(m: Match, teams: TeamMap): string {
  const score = m.homeScore !== null && m.awayScore !== null ? ` \`${m.homeScore} - ${m.awayScore}\`` : "";
  const flag = m.status === "postponed" ? " ⏳ *ertelendi*" : m.status === "forfeit" ? " ⚖️ *hükmen*" : "";
  return `${team(teams, m.homeTeamId)} 🆚 ${team(teams, m.awayTeamId)}${score}${flag}`;
}

function roundLines(teamIds: readonly number[], roundMatches: readonly Match[], teams: TeamMap): string {
  const lines = roundMatches.map((m) => matchLine(m, teams));
  for (const id of byeTeams(teamIds, roundMatches.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId })))) {
    lines.push(`⏸️ ${team(teams, id)} — *bay*`);
  }
  return lines.join("\n").slice(0, 1024);
}

function halfLabel(half: 1 | 2): string {
  return half === 1 ? "1. Devre" : "2. Devre";
}

/** Tüm sezon fikstürü: devre başına bir (gerekirse birden fazla) kart; her hafta bir alan. */
export function buildFullFixtureEmbeds(league: League, teamIds: readonly number[], matches: readonly Match[], teams: TeamMap): EmbedBuilder[] {
  const embeds: EmbedBuilder[] = [];
  const perHalf = roundsPerHalf(teamIds.length);
  const rounds = totalRounds(teamIds.length);

  for (const half of [1, 2] as const) {
    let embed: EmbedBuilder | null = null;
    let size = 0;
    let part = 1;
    const newEmbed = () => {
      const e = new EmbedBuilder()
        .setColor(FIXTURE_COLOR)
        .setTitle(`📅 ${league.name} — Fikstür · ${halfLabel(half)}${part > 1 ? ` (${part})` : ""}`)
        .setFooter({ text: FOOTER });
      part += 1;
      return e;
    };
    const from = half === 1 ? 1 : perHalf + 1;
    const to = half === 1 ? perHalf : rounds;
    for (let r = from; r <= to; r++) {
      const name = `${r}. Hafta`;
      const value = roundLines(teamIds, matches.filter((m) => m.round === r), teams);
      const cost = name.length + value.length;
      if (!embed || size + cost > EMBED_SAFE_CHARS || (embed.data.fields?.length ?? 0) >= FIELDS_MAX) {
        if (embed) embeds.push(embed);
        embed = newEmbed();
        size = 0;
      }
      embed.addFields({ name, value });
      size += cost;
    }
    if (embed) embeds.push(embed);
  }
  return embeds;
}

/** Haftanın (günün) fikstürü. `day`: bu haftanın oynandığı gün. */
export function buildWeekEmbed(
  league: League,
  round: number,
  day: Date,
  teamIds: readonly number[],
  roundMatches: readonly Match[],
  teams: TeamMap,
): EmbedBuilder {
  const half = roundMatches[0]?.half ?? (round <= roundsPerHalf(teamIds.length) ? 1 : 2);
  return new EmbedBuilder()
    .setColor(FIXTURE_COLOR)
    .setTitle(`📅 ${league.name} — ${round}. Hafta`)
    .setDescription(
      `${halfLabel(half)} · ${round}/${totalRounds(teamIds.length)} · 📆 ${time(day, TimestampStyles.LongDate)}\n\n${roundLines(teamIds, roundMatches, teams)}`,
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

const NAME_WIDTH = 16;

function cell(value: string | number, width: number, align: "left" | "right" = "right"): string {
  const s = String(value);
  return align === "left" ? s.padEnd(width) : s.padStart(width);
}

function shortName(name: string): string {
  return name.length <= NAME_WIDTH ? name : `${name.slice(0, NAME_WIDTH - 1)}…`;
}

/** Puan durumu: hizalı tablo (kod bloğu). */
export function buildStandingsEmbed(league: League, rows: readonly StandingRow[], teams: TeamMap, playedRounds: number): EmbedBuilder {
  const header = `${cell("#", 2)}  ${cell("Takım", NAME_WIDTH, "left")} ${cell("O", 3)}${cell("G", 3)}${cell("B", 3)}${cell("M", 3)}${cell("A", 4)}${cell("Y", 4)}${cell("Av", 5)}${cell("P", 4)}`;
  const lines = rows.map((r, i) => {
    const name = shortName(teams.get(r.teamId)?.name ?? `#${r.teamId}`);
    const gd = r.goalDiff > 0 ? `+${r.goalDiff}` : String(r.goalDiff);
    return `${cell(i + 1, 2)}  ${cell(name, NAME_WIDTH, "left")} ${cell(r.played, 3)}${cell(r.won, 3)}${cell(r.drawn, 3)}${cell(r.lost, 3)}${cell(r.goalsFor, 4)}${cell(r.goalsAgainst, 4)}${cell(gd, 5)}${cell(r.points, 4)}`;
  });
  const table = ["```", header, "─".repeat(header.length), ...lines, "```"].join("\n");
  const total = totalRounds(rows.length);
  return new EmbedBuilder()
    .setColor(STANDINGS_COLOR)
    .setTitle(`🏆 ${league.name} — Puan Durumu`)
    .setDescription(`${playedRounds > 0 ? `${playedRounds}/${total} hafta oynandı` : "Lig henüz başlamadı — tüm takımlar 0 puan"}\n${table}`.slice(0, 4096))
    .addFields({ name: "Kısaltmalar", value: "O oynanan · G galibiyet · B beraberlik · M mağlubiyet · A atılan · Y yenilen · Av averaj · P puan" })
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

export function startedLine(nextPostAt: Date, rounds: number): string {
  return `${rounds} hafta sürecek (1 hafta = 1 gün). 1. hafta ${time(nextPostAt, TimestampStyles.LongDateTime)} tarihinde paylaşılacak; sonra her gün aynı saatte sıradaki hafta ve güncel puan durumu.`;
}
