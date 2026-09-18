import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { League } from "../src/db/leagues.ts";
import type { Match } from "../src/db/matches.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { buildFullFixtureEmbeds, buildStandingsEmbed, buildWeekEmbed } from "../src/lig/render.ts";
import { computeStandings } from "../src/lig/standings.ts";

const league: League = {
  id: 1, guildId: "g", seasonId: 1, name: "Süper Lig", teamCount: 5, fixtureChannelId: "cf", standingsChannelId: "cs",
  status: "active", createdBy: "o", startedAt: null, nextPostAt: null, lastPostedRound: 0, createdAt: "x",
};
const ids = [1, 2, 3, 4, 5];
const teams = new Map(ids.map((id) => [id, { name: id === 1 ? "Çok Uzun Bir Takım Adı Burada" : `Takım ${id}`, roleId: id === 2 ? "r2" : null }]));
const matches: Match[] = generateDoubleRoundRobin(ids).map((m, i) => ({
  id: i + 1, leagueId: 1, round: m.round, half: m.half, homeTeamId: m.home, awayTeamId: m.away, homeScore: null, awayScore: null, status: "scheduled",
}));

describe("fikstür ve puan durumu kartları", () => {
  it("tüm fikstür: devre başına kart, hafta başına alan, rol varsa rol etiketi, bay satırı", () => {
    const embeds = buildFullFixtureEmbeds(league, ids, matches, teams).map((e) => e.toJSON());
    assert.equal(embeds.length, 2);
    assert.match(embeds[0]!.title ?? "", /1\. Devre/);
    assert.equal(embeds[0]!.fields?.length, 5, "5 takım → devrede 5 hafta");
    assert.equal(embeds[1]!.fields?.[0]?.name, "6. Hafta");
    const all = embeds.flatMap((e) => e.fields?.map((f) => f.value) ?? []).join("\n");
    assert.match(all, /<@&r2>/);
    assert.match(all, /⏸️ .* — \*bay\*/);
  });
  it("haftalık kart", () => {
    const e = buildWeekEmbed(league, 3, new Date("2026-09-22T23:00:00Z"), ids, matches.filter((m) => m.round === 3), teams).toJSON();
    assert.equal(e.title, "📅 Süper Lig — 3. Hafta");
    assert.match(e.description ?? "", /1\. Devre · 3\/10 · 📆 <t:1790118000:D>/);
  });
  it("puan durumu: hizalı tablo, uzun ad kısaltılır, sıfır durumu açıklaması", () => {
    const rows = computeStandings(ids, [], new Map([...teams].map(([id, t]) => [id, t.name])));
    const e = buildStandingsEmbed(league, rows, teams, 0).toJSON();
    assert.equal(e.title, "🏆 Süper Lig — Puan Durumu");
    assert.match(e.description ?? "", /```[\s\S]*Takım[\s\S]*```/);
    assert.match(e.description ?? "", /Çok Uzun Bir Ta…/);
    assert.match(e.description ?? "", /henüz başlamadı/);
    const lines = (e.description ?? "").split("\n").filter((l) => /^\s*\d+\s{2}/.test(l));
    assert.equal(lines.length, 5);
    assert.ok(new Set(lines.map((l) => l.length)).size === 1, "satırlar aynı genişlikte");
  });
});
