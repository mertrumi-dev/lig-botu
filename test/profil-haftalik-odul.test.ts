// Profil / piyasa değeri: "Maçın Adamı" ve "Haftanın Takımı" yalnızca krallık paylaşımının ödül verdiği haftalardan sayılır
// (kapanmış haftalar; paylaşım bittiyse son hafta da). Açık hafta sayılmaz (gece değişebilir, değer düşmesin); kupada haftalık ödül yok.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { cupGroups, cupLeague, getOrCreateCup, setCupFormat, setCupGroups, setCupTeamsFromLeague, startCup } from "../src/db/cups.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches, type Match } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { approveReport, createReport, upsertStat } from "../src/db/reports.ts";
import { getCurrentSeason, getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { computeValue } from "../src/deger/value.ts";
import { groupFixtures } from "../src/kupa/format.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";
import { leagueWeeklyHonours, loadPlayerProfile } from "../src/profil/data.ts";

const GUILD = "2000";
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000);

/** 4 takım × 4 oyuncu (GK c1, DEF c2, OS, FW), takımlar geçmişte onaylı (maçlar kadro aralığına düşsün). */
function setup(prefix: string) {
  setLevel("error");
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const db = openDatabase(dir);
  const seasonId = getOrCreateSeason(db, GUILD, 1).id;
  const teamIds: number[] = [];
  const fw = new Map<number, number>(); // takım → forvet oyuncusu
  let u = 0;
  for (let t = 0; t < 4; t++) {
    const roster: Array<{ playerId: number; role: "c1" | "c2" | "player" }> = [];
    for (const [i, position] of (["gk", "def", "os", "fw"] as const).entries()) {
      const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `Oyuncu${u}`, gameId: `#id${u}`, avatarPath: "x", position });
      approve(db, p.id, "s");
      roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
      if (position === "fw") fw.set(t, p.id);
      u += 1;
    }
    const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: `u${t * 4}`, roster });
    approveApplication(db, app.id, "s");
    teamIds.push(app.id);
  }
  db.prepare("UPDATE team_applications SET decided_at = '2026-01-01T00:00:00.000Z'").run();
  const fwOf = (teamId: number) => fw.get(teamIds.indexOf(teamId))!;
  return { dir, db, seasonId, teamIds, fwOf };
}

/** Maçı onaylı yazar; ev sahibinin forveti `goals` gol atar (istatistik). */
function approveMatch(db: Database, m: Match, fwOf: (teamId: number) => number, homeScore: number, awayScore: number, goals: number): void {
  const r = createReport(db, { matchId: m.id, leagueId: m.leagueId, round: m.playRound, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore, awayScore, reportedBy: "c", reporterTeamId: m.homeTeamId, media: [] });
  if (goals > 0) upsertStat(db, r.id, m.homeTeamId, fwOf(m.homeTeamId), goals, 0, 0);
  assert.ok(approveReport(db, r.id, "staff"));
}

describe("haftalık ödüller: açık hafta sayılmaz, kapanınca sayılır", () => {
  let s: ReturnType<typeof setup>;
  let leagueId: number;
  const honours = (playerId: number) => leagueWeeklyHonours(s.db, leagueId).get(playerId) ?? { potw: 0, totw: 0 };
  const profile = (playerId: number) => loadPlayerProfile(s.db, playerId, getCurrentSeason(s.db, GUILD))!;

  before(() => {
    s = setup("lig-profil-odul-");
    const l = createLeague(s.db, { guildId: GUILD, seasonId: s.seasonId, name: "Yüce Lig", nameKey: "yüce lig", teamCount: 4, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds: s.teamIds });
    leagueId = l.id;
    startLeague(s.db, leagueId, generateDoubleRoundRobin(getLeagueTeamIds(s.db, leagueId)), new Date());
    markPosted(s.db, leagueId, 1, TOMORROW); // 1. hafta paylaşıldı, açık
  });
  after(() => {
    s.db.close();
    rmSync(s.dir, { recursive: true, force: true });
  });

  it("açık haftada onaylanan maç ödül vermez; aynı gece ikinci maç onaylanınca değer düşmez", () => {
    const [a, b] = listMatches(s.db, leagueId, 1);
    const x = s.fwOf(a!.homeTeamId);
    const y = s.fwOf(b!.homeTeamId);
    approveMatch(s.db, a!, s.fwOf, 1, 0, 1); // X: 1 gol
    assert.deepEqual(honours(x), { potw: 0, totw: 0 }, "hafta açık: ödül yok");
    const before = profile(x);
    assert.deepEqual([before.current?.potw, before.current?.totw], [0, 0]);
    assert.deepEqual([before.honours.potw, before.honours.totw], [0, 0]);
    // 1,00 taban + 0,10 maç + 0,15 galibiyet + 0,50 gol (FW); ödül yok
    assert.equal(before.values.current, computeValue({ position: "fw", matches: 1, won: 1, drawn: 0, goals: 1, assists: 0, cleanSheets: 0, potw: 0, totw: 0 }));

    approveMatch(s.db, b!, s.fwOf, 3, 0, 3); // Y: 3 gol, aynı hafta
    assert.equal(profile(x).values.current, before.values.current, "X'in değeri düşmez");
    assert.deepEqual(honours(y), { potw: 0, totw: 0 });

    // 02:00: 2. hafta paylaşıldı → 1. hafta kapandı, ödüller (krallık paylaşımındaki gibi) sayılır.
    markPosted(s.db, leagueId, 2, TOMORROW);
    assert.deepEqual(honours(y), { potw: 1, totw: 1 }, "haftanın adamı + haftanın takımı (FW ilk)");
    assert.deepEqual(honours(x), { potw: 0, totw: 1 }, "haftanın takımı (FW yedek)");
    assert.ok(profile(x).values.current > before.values.current, "kapanınca değer artar");
  });

  it("kapanmış haftada geç onaylanan maç hemen sayılır (geç onay görselleri gibi)", () => {
    const [c, d] = listMatches(s.db, leagueId, 2);
    const cx = s.fwOf(c!.homeTeamId);
    const dx = s.fwOf(d!.homeTeamId);
    const base = { c: honours(cx).potw, d: honours(dx).potw }; // 1. haftadan kalanlar
    approveMatch(s.db, c!, s.fwOf, 2, 0, 2);
    assert.equal(honours(cx).potw, base.c, "2. hafta açık");
    markPosted(s.db, leagueId, 3, TOMORROW);
    assert.equal(honours(cx).potw, base.c + 1);
    approveMatch(s.db, d!, s.fwOf, 4, 0, 4); // 2. hafta kapandıktan sonra onaylandı
    assert.equal(honours(dx).potw, base.d + 1, "geç onay: haftanın adamı yeniden hesaplanır");
    assert.equal(honours(cx).potw, base.c);
  });

  it("son hafta: paylaşım bitince (next_post_at boş) sayılır", () => {
    const last = Math.max(...listMatches(s.db, leagueId).map((m) => m.round));
    markPosted(s.db, leagueId, last, TOMORROW); // son hafta açık
    const [e] = listMatches(s.db, leagueId, last);
    approveMatch(s.db, e!, s.fwOf, 5, 0, 5);
    const z = s.fwOf(e!.homeTeamId);
    const potwBefore = honours(z).potw;
    markPosted(s.db, leagueId, last, null); // son puan durumu atıldı, döngü bitti
    assert.equal(honours(z).potw, potwBefore + 1);
  });
});

describe("haftalık ödüller: kupada yok", () => {
  let s: ReturnType<typeof setup>;
  before(() => {
    s = setup("lig-profil-kupa-odul-");
  });
  after(() => {
    s.db.close();
    rmSync(s.dir, { recursive: true, force: true });
  });

  it("kupa maç günü kapanmış olsa da maçın adamı / haftanın takımı verilmez", () => {
    const cup = getOrCreateCup(s.db, { guildId: GUILD, seasonId: s.seasonId, kind: "ucl", createdBy: "o" });
    const [t0, t1] = s.teamIds;
    assert.ok(setCupTeamsFromLeague(s.db, cup.id, null, [t0!, t1!]));
    assert.ok(setCupFormat(s.db, cup.id, { groupCount: 1, groupSize: 2, groupLegs: 1, advancePerGroup: 1, bestExtra: 0 }));
    assert.ok(setCupGroups(s.db, cup.id, new Map([[t0!, 1], [t1!, 1]])));
    assert.ok(startCup(s.db, cup.id, groupFixtures(cupGroups(s.db, cup.id), 1), 2, new Date()));
    const league = cupLeague(s.db, cup);
    const [m] = listMatches(s.db, league.id, 1);
    approveMatch(s.db, m!, s.fwOf, 3, 0, 3);
    markPosted(s.db, league.id, 1, null);
    assert.equal(leagueWeeklyHonours(s.db, league.id).size, 0);
    const p = loadPlayerProfile(s.db, s.fwOf(m!.homeTeamId), getCurrentSeason(s.db, GUILD))!;
    assert.deepEqual([p.current?.goals, p.current?.potw, p.current?.totw], [3, 0, 0], "gol sayılır, haftalık ödül yok");
  });
});
