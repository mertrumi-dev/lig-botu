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
  it("eşit puanda ikili averaj genel averajdan önce gelir", () => {

    const rows = computeStandings([1, 2, 3], [m(1, 3, 9, 0), m(2, 3, 1, 0), m(1, 2, 0, 1)], names);
    assert.deepEqual(rows.map((r) => r.teamId), [2, 1, 3]);

    const rows2 = computeStandings([1, 2, 3], [m(1, 3, 9, 0), m(2, 3, 1, 0), m(1, 2, 1, 1)], names);
    assert.deepEqual(rows2.map((r) => r.teamId), [1, 2, 3]);
  });
  it("bildirilmeyen maç: oynanmış sayılır, gol yazılmaz, puan vermez; hükmen kaybı kırılım olur", () => {
    const rows = computeStandings([1, 2, 3], [m(1, 2, 0, 0, "played"), { ...m(1, 3, 0, 0, "played"), unreported: true }, m(2, 3, 3, 0, "forfeit")], names);
    const byId = new Map(rows.map((r) => [r.teamId, r]));
    assert.deepEqual([byId.get(1)!.played, byId.get(1)!.points, byId.get(1)!.drawn, byId.get(1)!.unreported], [2, 1, 1, 1]);
    assert.deepEqual([byId.get(3)!.played, byId.get(3)!.points, byId.get(3)!.forfeitLosses, byId.get(3)!.unreported], [2, 0, 1, 1]);
    assert.equal(byId.get(2)!.points, 4);

    const tie = computeStandings([1, 2, 3, 4], [m(1, 2, 3, 0, "forfeit"), m(3, 4, 3, 0, "played"), m(2, 4, 1, 1), m(1, 3, 1, 1)], names);
    assert.deepEqual(tie.map((r) => r.teamId).slice(2), [4, 2], "4 ve 2 eşit: 2'nin hükmen kaybı var → 4 önde");
  });
});

