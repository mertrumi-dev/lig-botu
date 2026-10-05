// Fikstür ve puan tablosu gönderilerinin METİN kısmı (görselin üstündeki satırlar).
// Görselin kendisi image.ts'de. Metin, takımların rol etiketiyle bildirim almasını sağlar; skor yazılmaz.

import { TimestampStyles, roleMention, time } from "discord.js";
import type { League } from "../db/leagues.ts";
import type { Match } from "../db/matches.ts";
import { byeTeams } from "./fixture.ts";

export interface TeamInfo {
  readonly name: string;
  readonly roleId: string | null;
  /** Diskteki tam yol (görsel için); yoksa null */
  readonly logoPath: string | null;
}
export type TeamMap = ReadonlyMap<number, TeamInfo>;

const CONTENT_MAX = 1900; // Discord mesaj sınırı 2000

export function teamLabel(teams: TeamMap, id: number): string {
  const t = teams.get(id);
  if (!t) return `#${id}`;
  return t.roleId ? roleMention(t.roleId) : `**${t.name}**`;
}

/** Haftanın maçları: "A 🆚 B" satırları + bay. */
export function roundLines(teamIds: readonly number[], roundMatches: readonly Match[], teams: TeamMap): string[] {
  const lines = roundMatches.map((m) => `${teamLabel(teams, m.homeTeamId)} 🆚 ${teamLabel(teams, m.awayTeamId)}${m.status === "forfeit" ? " ⚖️ *hükmen*" : ""}`);
  for (const id of byeTeams(teamIds, roundMatches.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId })))) {
    lines.push(`⏸️ ${teamLabel(teams, id)} — *bay*`);
  }
  return lines;
}

export function weekText(league: League, round: number, totalRounds: number, day: Date, teamIds: readonly number[], roundMatches: readonly Match[], teams: TeamMap): string {
  const head = `📅 **${league.name} — ${round}. Hafta** (${round}/${totalRounds}) · ${time(day, TimestampStyles.LongDate)}`;
  return [head, ...roundLines(teamIds, roundMatches, teams)].join("\n").slice(0, CONTENT_MAX);
}

export function standingsText(league: League, playedRounds: number, totalRounds: number): string {
  const state = playedRounds > 0 ? `${playedRounds}/${totalRounds} hafta oynandı` : "lig henüz başlamadı";
  return `🏆 **${league.name} — Puan Tablosu** · ${state}`;
}

export function startedLine(nextPostAt: Date, rounds: number): string {
  return `${rounds} hafta sürecek (1 hafta = 1 gün). 1. hafta ${time(nextPostAt, TimestampStyles.LongDateTime)} tarihinde paylaşılacak; sonra her gün 02:00'de sıradaki hafta (puan tablosu canlı mesajda güncellenir).`;
}

/** Fikstür mesajının metni: yalnızca o hafta oynayan (ve bay geçen) takımların rol etiketleri; maçlar görselde. Rolü olmayan takım yazılmaz. */
export function weekMentions(round: number, teamIds: readonly number[], roundMatches: readonly Match[], teams: TeamMap): string {
  const ids = new Set<number>();
  for (const m of roundMatches.filter((x) => x.round === round)) ids.add(m.homeTeamId).add(m.awayTeamId);
  for (const id of byeTeams(teamIds, roundMatches.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId })))) ids.add(id);
  return [...ids].map((id) => teams.get(id)?.roleId).filter((r): r is string => Boolean(r)).map(roleMention).join(" ");
}
