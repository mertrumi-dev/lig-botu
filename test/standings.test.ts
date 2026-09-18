import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeStandings } from "../src/lig/standings.ts";

const names = new Map([[1, "Aslan"], [2, "Kartal"], [3, "Boğa"], [4, "Çita"]]);
const m = (home: number, away: number, hs: number | null, as: number | null, status = "played") => ({ home, away, homeScore: hs, awayScore: as, status });

describe("puan durumu", () => {
  it("puan, averaj ve sıralama; oynanmamış maçlar sayılmaz", () => {
    const rows = computeStandings([1, 2, 3, 4], [m(1, 2, 3, 1), m(3, 4, 0, 0), m(2, 3, 2, 2), m(1, 4, null, null, "scheduled"), m(4, 1, 1, 0, "forfeit")], names);
    assert.deepEqual(
      rows.map((r) => [r.teamId, r.played, r.won, r.drawn, r.lost, r.goalsFor, r.goalsAgainst, r.goalDiff, r.points]),
      [
        [1, 2, 1, 0, 1, 3, 2, 1, 3],
        [4, 2, 1, 1, 0, 1, 0, 1, 4],
        [2, 2, 0, 1, 1, 3, 5, -2, 1],
        [3, 2, 0, 2, 0, 2, 2, 0, 2],
      ].sort((a, b) => b[8]! - a[8]! || b[7]! - a[7]! || b[5]! - a[5]!),
    );
    assert.deepEqual(rows.map((r) => r.teamId), [4, 1, 3, 2]);
  });
  it("eşitlikte isme göre (Türkçe) sıralar", () => {
    const rows = computeStandings([2, 1, 3], [], names);
    assert.deepEqual(rows.map((r) => names.get(r.teamId)), ["Aslan", "Boğa", "Kartal"]);
    assert.ok(rows.every((r) => r.points === 0 && r.played === 0));
  });
});
