// Maç sonucu mesajının METNİ — kullanıcının elle yazdığı formatın birebir aynısı (saf, test edilebilir):
//   Hannover <ev emoji> 3 – 0 <dep emoji> Livingston
//   (boş satır)
//   <ev emoji> | Paz ⚽⚽
//   <ev emoji> | Pogba 👟
//   – – – – – –
//   <dep emoji> | Correa ⚽
// Hükmen / süre sonu gibi durumlarda istatistik yerine "( Hükmen )" satırı.

import type { StatRow } from "../db/reports.ts";
import { ownGoals } from "./validation.ts";

export interface ResultEmojis {
  readonly goal: string;
  readonly assist: string;
  readonly cs: string;
}

export const DEFAULT_EMOJIS: ResultEmojis = { goal: "⚽", assist: "🅰️", cs: "🧤" };

export interface ResultTeam {
  readonly name: string;
  /** Sunucu emojisi "<:ad:id>" ya da null (emoji yoksa ad yalnız yazılır) */
  readonly emoji: string | null;
  readonly score: number;
  readonly stats: readonly StatRow[];
}

export interface ResultMessageInput {
  readonly home: ResultTeam;
  readonly away: ResultTeam;
  readonly emojis: ResultEmojis;
  /** İstatistik yerine gösterilecek not: "Hükmen", "Sonuç bildirilmedi" */
  readonly note?: string;
}

const SEPARATOR = "– – – – – –";
const CONTENT_MAX = 1900;

function repeat(emoji: string, n: number): string {
  return n > 0 ? emoji.repeat(n) : "";
}

/** Bir takımın istatistik satırları: "<emoji> | Oyuncu ⚽⚽👟". Sıfır satırı olan oyuncu yazılmaz; KK varsa son satır. */
export function teamLines(team: ResultTeam, emojis: ResultEmojis): string[] {
  const prefix = team.emoji ? `${team.emoji} | ` : "| ";
  const lines: string[] = [];
  for (const s of team.stats) {
    const marks = `${repeat(emojis.goal, s.goals)}${repeat(emojis.assist, s.assists)}${repeat(emojis.cs, s.cleanSheets)}`;
    if (!marks) continue;
    lines.push(`${prefix}${s.gameName} ${marks}`);
  }
  const kk = ownGoals(team.score, team.stats.reduce((a, s) => a + s.goals, 0));
  if (kk > 0) lines.push(`${prefix}KK ${repeat(emojis.goal, kk)}`);
  return lines;
}

export function formatResultMessage(input: ResultMessageInput): string {
  const h = input.home;
  const a = input.away;
  const header = `${h.name}${h.emoji ? ` ${h.emoji}` : ""} ${h.score} – ${a.score}${a.emoji ? ` ${a.emoji}` : ""} ${a.name}`;
  const body: string[] = [];
  if (input.note) {
    body.push(`( ${input.note} )`);
  } else {
    const homeLines = teamLines(h, input.emojis);
    const awayLines = teamLines(a, input.emojis);
    if (homeLines.length > 0) body.push(...homeLines);
    if (homeLines.length > 0 && awayLines.length > 0) body.push(SEPARATOR);
    if (awayLines.length > 0) body.push(...awayLines);
  }
  return [header, "", ...body].join("\n").trimEnd().slice(0, CONTENT_MAX);
}
