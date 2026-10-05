import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { approveReport, createReport, upsertStat } from "../src/db/reports.ts";
import { openScheduling, resolveForfeit } from "../src/db/scheduling.ts";
import { getCurrentSeason, getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { renderPlayerCardImage } from "../src/gorsel/kart.ts";
import { loadPlayerCard } from "../src/kart/data.ts";
import { ATTR_KEYS, POSITION_WEIGHTS, computeCard, tierOf, type CardInput } from "../src/kart/rating.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";

const empty: CardInput = { position: "fw", matches: 0, playedMatches: 0, goals: 0, assists: 0, conceded: 0, pointMatches: 0, won: 0, drawn: 0, potw: 0, totw: 0 };

describe("kart reytingi (saf)", () => {
  it("maçı olmayan oyuncu: başlangıç değerleri, bronz", () => {
    const c = computeCard(empty);
    assert.deepEqual(c.attrs, { gol: 50, ast: 50, sav: 50, frm: 50, etk: 50, tec: 40 });
    assert.equal(c.overall, 50);
    assert.equal(c.tier, "bronz");
  });

  it("mevki ağırlıkları toplamı 1", () => {
    for (const w of Object.values(POSITION_WEIGHTS)) assert.ok(Math.abs(ATTR_KEYS.reduce((s, k) => s + w[k], 0) - 1) < 1e-9);
  });

  it("tek maçlık patlama kartı uçurmaz; aynı oran çok maçta yükselir", () => {
    const one = computeCard({ ...empty, matches: 1, playedMatches: 1, goals: 3, pointMatches: 1, won: 1 });
    const many = computeCard({ ...empty, matches: 12, playedMatches: 12, goals: 36, pointMatches: 12, won: 12 });
    assert.ok(one.attrs.gol < 70, `1 maç: ${one.attrs.gol}`);
    assert.ok(many.attrs.gol > 85, `12 maç: ${many.attrs.gol}`);
    assert.ok(many.overall > one.overall);
  });

  it("sınırlar: değerler 35-99, genel 1-99", () => {
    const huge = computeCard({ ...empty, matches: 40, playedMatches: 40, goals: 400, assists: 400, conceded: 0, pointMatches: 40, won: 40, potw: 40, totw: 40 });
    for (const k of ATTR_KEYS) assert.ok(huge.attrs[k] <= 99);
    assert.ok(huge.overall <= 99);
    assert.equal(huge.tier, "elit");
    const awful = computeCard({ ...empty, position: "def", matches: 40, playedMatches: 40, conceded: 400, pointMatches: 40 });
    for (const k of ATTR_KEYS) assert.ok(awful.attrs[k] >= 35, `${k}: ${awful.attrs[k]}`);
  });

  it("mevki farkı: aynı istatistikte forvet golcüsü, kaleci savunmayla öne çıkar", () => {
    const scorer = { ...empty, matches: 10, playedMatches: 10, goals: 12, conceded: 30, pointMatches: 10, won: 5 };
    assert.ok(computeCard({ ...scorer, position: "fw" }).overall > computeCard({ ...scorer, position: "gk" }).overall);
    const wall = { ...empty, matches: 10, playedMatches: 10, goals: 0, conceded: 5, pointMatches: 10, won: 5 };
    assert.ok(computeCard({ ...wall, position: "gk" }).overall > computeCard({ ...wall, position: "fw" }).overall);
  });

  it("derece eşikleri", () => {
    assert.deepEqual([59, 60, 74, 75, 84, 85].map(tierOf), ["bronz", "gumus", "gumus", "altin", "altin", "elit"]);
  });
});

describe("kart verisi (veritabanı)", () => {
  const GUILD = "1000";
  let dir: string;
  let db: Database;
  const teamIds: number[] = [];
  const players: number[][] = [];

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-kart-test-"));
    db = openDatabase(dir);
    const seasonId = getOrCreateSeason(db, GUILD, 1).id;
    let u = 0;
    for (let t = 0; t < 2; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      const ids: number[] = [];
      for (let i = 0; i < 4; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `Oyuncu${u}`, gameId: `#id${u}`, avatarPath: "x", position: i === 0 ? "gk" : i === 1 ? "def" : "fw" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        ids.push(p.id);
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
      players.push(ids);
    }
    db.prepare("UPDATE team_applications SET decided_at = '2026-01-01T00:00:00.000Z'").run();
    const l = createLeague(db, { guildId: GUILD, seasonId, name: "Yüce Lig", nameKey: "yüce lig", teamCount: 2, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), new Date());
    markPosted(db, l.id, 2, null);
    openScheduling(db, l.id, 1, new Date("2026-06-01T17:00:00.000Z"));
    openScheduling(db, l.id, 2, new Date("2026-06-02T17:00:00.000Z"));
    // 1. hafta: Takım 0, 3-1 kazanır (istatistikli, onaylı). 2. hafta: Takım 1 hükmen kaybeder.
    const [m1, m2] = listMatches(db, l.id);
    const t0Home = m1!.homeTeamId === teamIds[0];
    const r1 = createReport(db, { matchId: m1!.id, leagueId: l.id, round: 1, homeTeamId: m1!.homeTeamId, awayTeamId: m1!.awayTeamId, homeScore: t0Home ? 3 : 1, awayScore: t0Home ? 1 : 3, reportedBy: "c", reporterTeamId: m1!.homeTeamId, media: [] });
    upsertStat(db, r1.id, teamIds[0]!, players[0]![2]!, 2, 1, 0);
    upsertStat(db, r1.id, teamIds[0]!, players[0]![3]!, 1, 0, 0);
    upsertStat(db, r1.id, teamIds[1]!, players[1]![2]!, 1, 0, 0);
    approveReport(db, r1.id, "staff");
    assert.equal(resolveForfeit(db, m2!.id, teamIds[1]!, null, 3), true);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("girdiler: hükmen puana sayılır, gol/savunma oranına sayılmaz; maçın adamı ve haftanın takımı", () => {
    const c = loadPlayerCard(db, players[0]![2]!, getCurrentSeason(db, GUILD))!;
    assert.equal(c.team?.name, "Takım 0");
    assert.equal(c.leagueName, "Yüce Lig");
    assert.equal(c.seasonNumber, 1);
    assert.deepEqual(
      { m: c.input.matches, p: c.input.playedMatches, g: c.input.goals, a: c.input.assists, c: c.input.conceded, pm: c.input.pointMatches, w: c.input.won, potw: c.input.potw, totw: c.input.totw },
      { m: 2, p: 1, g: 2, a: 1, c: 1, pm: 2, w: 2, potw: 1, totw: 1 },
    );
    assert.deepEqual(c.summary, { matches: 2, goals: 2, assists: 1, cleanSheets: 0 });
    assert.ok(c.rating.overall > 50, "iyi başlangıç başlangıç değerinin üstünde");
    // Kaybeden takımın kalecisi: 3 gol yedi, iki yenilgi → başlangıcın altında
    const gk = loadPlayerCard(db, players[1]![0]!, getCurrentSeason(db, GUILD))!;
    assert.equal(gk.input.conceded, 3);
    assert.ok(gk.rating.overall < 50);
  });

  it("sezon yoksa sıfır girdi; olmayan oyuncu null", () => {
    const c = loadPlayerCard(db, players[0]![2]!, null)!;
    assert.equal(c.team, null);
    assert.equal(c.rating.overall, 50);
    assert.equal(loadPlayerCard(db, 99999, null), null);
  });

  it("görsel: dört derece, takımlı/takımsız, fotoğraflı/fotoğrafsız çizilir (PNG)", async () => {
    for (const [tier, overall] of [["bronz", 50], ["gumus", 66], ["altin", 78], ["elit", 90]] as const) {
      const png = await renderPlayerCardImage({
        name: "Çok Uzun Bir Oyuncu Adı Örneği", position: tier === "bronz" ? null : "gk", overall, tier, attrs: { gol: 50, ast: 60, sav: 70, frm: 80, etk: 90, tec: 99 },
        team: tier === "gumus" ? null : { name: "Takım", logoPath: null }, leagueName: "Yüce Lig", seasonNumber: 1,
        photo: tier === "altin" ? Buffer.from("bozuk") : null, summary: { matches: 1, goals: 2, assists: 3, cleanSheets: 4 },
      });
      assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
    }
  });
});
