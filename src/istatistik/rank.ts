import { POSITION_KEYS, type Position } from "../kayit/positions.ts";
import type { PlayerTotals } from "./stats.ts";

export type StatKey = "goals" | "assists" | "cleanSheets";

const collator = new Intl.Collator("tr");

function byKeys(keys: readonly StatKey[]): (a: PlayerTotals, b: PlayerTotals) => number {
  return (a, b) => {
    for (const k of keys) if (b[k] !== a[k]) return b[k] - a[k];
    return collator.compare(a.gameName, b.gameName);
  };
}

const ORDER: Record<StatKey, readonly StatKey[]> = {
  goals: ["goals", "assists", "cleanSheets"],
  assists: ["assists", "goals", "cleanSheets"],
  cleanSheets: ["cleanSheets", "goals", "assists"],
};

export function leaders(totals: readonly PlayerTotals[], key: StatKey, n = 3): PlayerTotals[] {
  return totals.filter((t) => t[key] > 0).sort(byKeys(ORDER[key])).slice(0, n);
}

export function statTotal(t: PlayerTotals): number {
  return t.goals + t.assists + t.cleanSheets;
}

function byTotal(a: PlayerTotals, b: PlayerTotals): number {
  const d = statTotal(b) - statTotal(a);
  return d !== 0 ? d : byKeys(["goals", "assists", "cleanSheets"])(a, b);
}

export function playerOfWeek(weekTotals: readonly PlayerTotals[]): PlayerTotals | null {
  const candidates = weekTotals.filter((t) => statTotal(t) > 0).sort(byTotal);
  return candidates[0] ?? null;
}

export interface TeamOfWeek {

  readonly starters: Readonly<Record<Position, PlayerTotals | null>>;

  readonly subs: Readonly<Record<Position, PlayerTotals | null>>;
}

export function teamOfWeek(weekTotals: readonly PlayerTotals[]): TeamOfWeek {
  const starters = {} as Record<Position, PlayerTotals | null>;
  const subs = {} as Record<Position, PlayerTotals | null>;
  for (const pos of POSITION_KEYS) {
    const pool = weekTotals.filter((t) => t.position === pos && statTotal(t) > 0);
    pool.sort(pos === "gk" ? byKeys(["cleanSheets", "goals", "assists"]) : byTotal);
    starters[pos] = pool[0] ?? null;
    subs[pos] = pool[1] ?? null;
  }
  return { starters, subs };
}

export function hasAnyone(t: TeamOfWeek): boolean {
  return POSITION_KEYS.some((p) => t.starters[p] !== null);
}

