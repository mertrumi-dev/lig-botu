import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { League } from "../src/db/leagues.ts";
import type { Match } from "../src/db/matches.ts";
import { generateDoubleRoundRobin, totalRounds } from "../src/lig/fixture.ts";
import { renderStandingsImage, renderWeekImage, type ImageTeam } from "../src/lig/image.ts";
import { roundLines, standingsText, weekText } from "../src/lig/render.ts";
import { computeStandings } from "../src/lig/standings.ts";

const league: League = {
  id: 1, guildId: "g", seasonId: 1, name: "Süper Lig", teamCount: 5, fixtureChannelId: "cf", standingsChannelId: "cs",
  status: "active", createdBy: "o", startedAt: null, nextPostAt: null, lastPostedRound: 0, liveStandingsMessageId: null, liveKingsMessageId: null, forfeitRightsChannelId: null, postponeRightsChannelId: null, liveForfeitRightsMessageId: null, livePostponeRightsMessageId: null, finishedAt: null, createdAt: "x",
  resultReviewChannelId: null, resultsChannelId: null, scheduleChannelId: null, dailyMatchesChannelId: null, kingsChannelId: null, potwChannelId: null, totwChannelId: null, announceChannelId: null, transferChannelId: null, releaseChannelId: null, transferOpen: false, transferMessageId: null, cupId: null,
};
const ids = [1, 2, 3, 4, 5];
const teams = new Map(ids.map((id) => [id, { name: id === 1 ? "Çok Uzun Bir Takım Adı Burada Gerçekten Uzun" : `Takım ${id}`, roleId: id === 2 ? "r2" : null, logoPath: null }]));
const matches: Match[] = generateDoubleRoundRobin(ids).map((m, i) => ({
  id: i + 1, leagueId: 1, round: m.round, half: m.half, homeTeamId: m.home, awayTeamId: m.away, homeScore: null, awayScore: null, status: "scheduled", playRound: m.round, unreported: false,
}));

function pngSize(buf: Buffer): { w: number; h: number } {
  assert.equal(buf.toString("latin1", 1, 4), "PNG", "PNG imzası");
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe("fikstür / puan tablosu metinleri", () => {
  it("hafta metni: rol etiketi, bay satırı, skor yok", () => {
    const text = weekText(league, 3, totalRounds(ids.length), new Date("2026-09-22T23:00:00Z"), ids, matches.filter((m) => m.round === 3), teams);
    assert.match(text, /^📅 \*\*Süper Lig — 3\. Hafta\*\* \(3\/10\)/);
    assert.match(text, /<@&r2>/);
    assert.match(text, /⏸️ .* — \*bay\*/);
    assert.doesNotMatch(text, /\d+ - \d+/);
    assert.ok(text.length <= 2000);
  });
  it("hafta satırları maç sayısı + bay kadar", () => {
    const lines = roundLines(ids, matches.filter((m) => m.round === 1), teams);
    assert.equal(lines.length, 3, "5 takım: 2 maç + 1 bay");
  });
  it("tam fikstür ve puan tablosu başlık metinleri", () => {
    assert.match(standingsText(league, 0, 10), /henüz başlamadı/);
    assert.match(standingsText(league, 4, 10), /4\/10 hafta/);
  });
});

describe("fikstür / puan tablosu görselleri", () => {
  const imageTeams = new Map<number, ImageTeam>([...teams].map(([id, t]) => [id, { id, name: t.name, logoPath: null }]));

  it("hafta görseli: geçerli PNG; yükseklik satır (maç + bay) sayısıyla büyür", async () => {
    const r1 = matches.filter((m) => m.round === 1);
    const one = pngSize(await renderWeekImage({ leagueName: "Süper Lig", seasonNumber: 1, round: 1, totalRounds: 10, matches: r1.slice(0, 1), byes: [], teams: imageTeams }));
    const withBye = pngSize(await renderWeekImage({ leagueName: "Süper Lig", seasonNumber: 1, round: 1, totalRounds: 10, matches: r1, byes: [5], teams: imageTeams }));
    assert.equal(one.w, 1200);
    assert.equal(withBye.w, 1200);
    assert.ok(withBye.h > one.h, "daha çok satır → daha uzun görsel");
  });
  it("hafta görseli: kapasiteden (8) fazla maç hata vermez", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...matches[0]!, id: 100 + i, homeTeamId: 1, awayTeamId: 2 }));
    await assert.doesNotReject(renderWeekImage({ leagueName: "L", seasonNumber: 15, round: 1, totalRounds: 10, matches: many, byes: [], teams: imageTeams }));
  });
  it("puan tablosu görseli: geçerli PNG; logosuz takımlar ve çok uzun ad sorun çıkarmaz", async () => {
    const rows = computeStandings(ids, [], new Map([...teams].map(([id, t]) => [id, t.name])));
    const png = await renderStandingsImage({ leagueName: "Süper Lig", seasonNumber: 15, playedRounds: 0, totalRounds: 10, rows, teams: imageTeams });
    const { w, h } = pngSize(png);
    assert.equal(w, 1200);
    assert.ok(h > 600);
  });
  it("var olmayan logo yolu hata vermez", async () => {
    const withBadLogo = new Map(imageTeams);
    withBadLogo.set(1, { id: 1, name: "X", logoPath: "C:/yok/boyle/bir/dosya.png" });
    const rows = computeStandings(ids, [], new Map([...teams].map(([id, t]) => [id, t.name])));
    await assert.doesNotReject(renderStandingsImage({ leagueName: "L", seasonNumber: 15, playedRounds: 0, totalRounds: 10, rows, teams: withBadLogo }));
  });
});
