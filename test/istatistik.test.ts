import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, findById, insertPending, updatePosition } from "../src/db/players.ts";
import { approveReport, createReport, upsertStat } from "../src/db/reports.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { renderLeadersImage, renderMvpImage, renderTeamOfWeekImage } from "../src/istatistik/image.ts";
import { hasAnyone, leaders, playerOfWeek, statTotal, teamOfWeek } from "../src/istatistik/rank.ts";
import { leagueTotals, roundTotals, type PlayerTotals } from "../src/istatistik/stats.ts";
import { parsePosition, positionLabel } from "../src/kayit/positions.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";

const GUILD = "1000";
const P = (name: string, position: PlayerTotals["position"], goals: number, assists = 0, cleanSheets = 0, team = "T"): PlayerTotals => ({
  playerId: name.length, gameName: name, position, avatarPath: "x", teamId: 1, teamName: team, goals, assists, cleanSheets,
});

describe("mevki", () => {
  it("dört mevki; başka değer null", () => {
    assert.equal(parsePosition("gk"), "gk");
    assert.equal(parsePosition(" FW "), "fw");
    assert.equal(parsePosition("kaleci"), null);
    assert.equal(parsePosition(undefined), null);
    assert.equal(positionLabel("os"), "OS · Orta saha");
    assert.equal(positionLabel(null), "—");
  });
});

describe("sıralama kuralları (saf)", () => {
  const all = [P("Ali", "fw", 5, 1), P("Veli", "fw", 5, 3), P("Can", "os", 2, 6), P("Kaleci1", "gk", 0, 0, 3), P("Kaleci2", "gk", 1, 0, 3), P("Kaleci3", "gk", 0, 2, 3), P("Sıfır", "def", 0)];
  it("gol kralı: gol → asist → ad; 0 olan girmez; ilk 3", () => {
    assert.deepEqual(leaders(all, "goals").map((p) => p.gameName), ["Veli", "Ali", "Can"]);
    assert.deepEqual(leaders(all, "assists").map((p) => p.gameName), ["Can", "Veli", "Kaleci3"]);
    assert.deepEqual(leaders(all, "cleanSheets").map((p) => p.gameName), ["Kaleci2", "Kaleci3", "Kaleci1"], "CS eşit: gol → asist → ad");
    assert.deepEqual(leaders([P("A", "fw", 0)], "goals"), []);
  });
  it("maçın adamı: gol+asist+CS en çok; eşitlikte gol", () => {
    assert.equal(playerOfWeek(all)?.gameName, "Veli", "8 = Can'ın 8'i; Veli'nin golü fazla");
    assert.equal(statTotal(P("X", "gk", 1, 2, 3)), 6);
    assert.equal(playerOfWeek([P("A", "fw", 0)]), null);
  });
  it("haftanın takımı: mevki başına ilk 4 + yedek; kaleci CS → gol → asist; mevkisiz ve istatistiksiz giremez", () => {
    const t = teamOfWeek([...all, P("Mevkisiz", null, 9), P("Def1", "def", 1, 1), P("Def2", "def", 0, 3), P("Def3", "def", 2, 0)]);
    assert.equal(t.starters.gk?.gameName, "Kaleci2");
    assert.equal(t.subs.gk?.gameName, "Kaleci3");
    assert.equal(t.starters.fw?.gameName, "Veli");
    assert.equal(t.subs.fw?.gameName, "Ali");
    assert.equal(t.starters.os?.gameName, "Can");
    assert.equal(t.subs.os, null);
    assert.equal(t.starters.def?.gameName, "Def2", "3 = Def2 (0+3) > Def1 (2) = Def3 (2)... toplam 3 > 2");
    assert.equal(t.subs.def?.gameName, "Def3", "toplam eşit (2): gol fazla olan");
    assert.equal(hasAnyone(t), true);
    assert.equal(hasAnyone(teamOfWeek([])), false);
  });
  it("haftanın kalecisi: CS alan yoksa en az gol yiyen; eşitse en farklı kazanan (2-1 ile 5-1 → 5-1); istatistiksiz kaleci de girer", () => {
    const K = (name: string, conceded: number, margin: number, cs = 0): PlayerTotals => ({ ...P(name, "gk", 0, 0, cs), conceded, margin });
    const t = teamOfWeek([K("İkiBir", 1, 1), K("BeşBir", 1, 4), K("ÜçGol", 3, -1)]);
    assert.equal(t.starters.gk?.gameName, "BeşBir");
    assert.equal(t.subs.gk?.gameName, "İkiBir");
    const withCs = teamOfWeek([K("BeşBir", 1, 4), K("Cs", 0, 1, 1)]);
    assert.equal(withCs.starters.gk?.gameName, "Cs", "CS alan kaleci önce");
    assert.equal(teamOfWeek([P("Sezonluk", "gk", 0)]).starters.gk, null, "yenilen gol bilgisi yoksa istatistiksiz kaleci girmez");
  });
});

describe("istatistik toplamları (veritabanı)", () => {
  let dir: string;
  let db: Database;
  let leagueId: number;
  const teamIds: number[] = [];
  const playerIds: number[] = [];

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-istatistik-test-"));
    db = openDatabase(dir);
    const seasonId = getOrCreateSeason(db, GUILD, 15).id;
    let u = 0;
    for (let t = 0; t < 2; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      for (let i = 0; i < 4; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, avatarPath: "x", position: i === 0 ? "gk" : "fw" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        playerIds.push(p.id);
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
    }
    const l = createLeague(db, { guildId: GUILD, seasonId, name: "Lig", nameKey: "lig", teamCount: 2, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), new Date());
    markPosted(db, l.id, 2, new Date());
    leagueId = l.id;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("yalnızca onaylı bildirimler sayılır; hafta ve sezon toplamları; mevki güncellenir", () => {
    const [m1, m2] = listMatches(db, leagueId);
    const r1 = createReport(db, { matchId: m1!.id, leagueId, round: 1, homeTeamId: m1!.homeTeamId, awayTeamId: m1!.awayTeamId, homeScore: 3, awayScore: 0, reportedBy: "c", reporterTeamId: m1!.homeTeamId, media: [] });
    const gk = playerIds[0]!;
    const fw = playerIds[1]!;
    upsertStat(db, r1.id, m1!.homeTeamId, fw, 2, 1, 0);
    upsertStat(db, r1.id, m1!.homeTeamId, gk, 0, 0, 1);
    assert.deepEqual(leagueTotals(db, leagueId), [], "onaysız bildirim sayılmaz");
    assert.equal(approveReport(db, r1.id, "staff"), true);

    const r2 = createReport(db, { matchId: m2!.id, leagueId, round: 2, homeTeamId: m2!.homeTeamId, awayTeamId: m2!.awayTeamId, homeScore: 1, awayScore: 2, reportedBy: "c", reporterTeamId: m2!.homeTeamId, media: [] });
    upsertStat(db, r2.id, m1!.homeTeamId, fw, 1, 0, 0);
    approveReport(db, r2.id, "staff");

    const season = leagueTotals(db, leagueId);
    assert.deepEqual(season.map((p) => [p.gameName, p.goals, p.assists, p.cleanSheets, p.teamName, p.position]), [["P1", 3, 1, 0, "Takım 0", "fw"], ["P0", 0, 0, 1, "Takım 0", "gk"]]);
    const withStats = (r: number) => roundTotals(db, leagueId, r).filter((p) => statTotal(p) > 0);
    assert.deepEqual(withStats(2).map((p) => [p.gameName, p.goals]), [["P1", 1]]);
    assert.deepEqual(withStats(1).map((p) => p.gameName), ["P1", "P0"]);
    // Kaleciler istatistiksiz de aday: 1. hafta 3-0 → Takım 0 kalecisi (CS satırı var) 0 yedi, Takım 1 kalecisi (kadrodaki tek GK) 3 yedi.
    const keepers = roundTotals(db, leagueId, 1).filter((p) => p.conceded !== undefined).map((p) => [p.gameName, p.conceded, p.margin]);
    assert.deepEqual(keepers.sort(), [["P0", 0, 3], ["P4", 3, -3]]);

    assert.equal(updatePosition(db, gk, "def"), true);
    assert.equal(findById(db, gk)?.position, "def");
    assert.equal(roundTotals(db, leagueId, 1).find((p) => p.playerId === gk)?.position, "def");
  });
});

describe("krallık görselleri", () => {
  function pngSize(buf: Buffer): { w: number; h: number } {
    assert.equal(buf.toString("latin1", 1, 4), "PNG");
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  it("TYL görselleri beklenen boyutta PNG üretir (krallık, haftanın oyuncusu, haftanın takımı)", async () => {
    const rows = [P("onbirnumarayim", "fw", 12, 4), P("kohn", "fw", 9, 7), P("Çok Uzun Bir Oyuncu Adı Burada", "os", 5, 1, 0, "Uzun Takım Adı Deneme FC")];
    assert.deepEqual(pngSize(await renderLeadersImage("goals", rows, { leagueName: "1. Lig", seasonNumber: 1, chip: "1. LİG · 3. HAFTA SONU" })), { w: 1200, h: 1200 });
    assert.deepEqual(pngSize(await renderLeadersImage("assists", rows.slice(0, 1))), { w: 1200, h: 1200 });
    assert.deepEqual(pngSize(await renderLeadersImage("cleanSheets", [])), { w: 1200, h: 1200 });
    assert.deepEqual(pngSize(await renderMvpImage({ seasonNumber: 1, round: 3, leagueName: "1. Lig", player: rows[0]!, avatarPath: null, teamLogoPath: null })), { w: 1200, h: 1500 });
    const team = teamOfWeek([P("ralsei", "gk", 0, 0, 1), P("Def", "def", 1, 2), P("Os", "os", 2, 3), P("Fw", "fw", 4, 1), P("Fw2", "fw", 2)]);
    assert.deepEqual(pngSize(await renderTeamOfWeekImage({ seasonNumber: 1, round: 3, leagueName: "1. Lig", team })), { w: 1200, h: 1500 });
  });
});
