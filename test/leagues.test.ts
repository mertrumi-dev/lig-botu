import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import {
  LeagueNameTakenError,
  TeamAlreadyInLeagueError,
  createLeague,
  findLeagueById,
  getLeagueTeamIds,
  listLeagues,
  listLeaguesDueForPost,
  markPosted,
  startLeague,
  teamsInLeagues,
  updateLeague,
  closeLeagueTeam,
  closedTeamIds,
  forfeitDueMatches,
  listLeagueSlots,
  replaceLeagueTeam,
  slotAliases,
  SlotReplaceError,
  findLeagueForTeam,
  finishLeague,
  listOpenLeagues,
  setLeagueChannels,
} from "../src/db/leagues.ts";
import { computeStandings } from "../src/lig/standings.ts";
import { listMatches, maxRound } from "../src/db/matches.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { approveReport, createReport } from "../src/db/reports.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { setLevel } from "../src/logger.ts";
import { teamNameKey } from "../src/takim/validation.ts";

const GUILD = "1000";

describe("ligler", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const teamIds: number[] = [];

  function league(name: string, ids: number[], extra: Partial<Parameters<typeof createLeague>[1]> = {}) {
    return createLeague(db, {
      guildId: GUILD,
      seasonId,
      name,
      nameKey: teamNameKey(name),
      teamCount: ids.length,
      fixtureChannelId: "cf",
      standingsChannelId: "cs",
      createdBy: "owner",
      teamIds: ids,
      ...extra,
    });
  }

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-leagues-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    // 4 takım × 4 oyuncu
    let u = 0;
    for (let t = 0; t < 5; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      for (let i = 0; i < 4; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, avatarPath: "x" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
    }
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM matches; DELETE FROM league_teams; DELETE FROM leagues;");
  });

  it("lige özel kanallar: boş başlar, kısmi güncellenir, bitmiş ligde değişmez; bitmemiş ligler ve takımın ligi bulunur", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    assert.equal(l.scheduleChannelId, null);
    assert.equal(l.announceChannelId, null);
    assert.equal(setLeagueChannels(db, l.id, {}), false, "boş yama");
    assert.equal(setLeagueChannels(db, l.id, { scheduleChannelId: "s1", kingsChannelId: "k1" }), true);
    let fresh = findLeagueById(db, l.id)!;
    assert.equal(fresh.scheduleChannelId, "s1");
    assert.equal(fresh.kingsChannelId, "k1");
    assert.equal(fresh.resultsChannelId, null, "verilmeyen alan dokunulmaz");
    assert.equal(setLeagueChannels(db, l.id, { kingsChannelId: "k2" }), true);
    assert.equal(findLeagueById(db, l.id)!.kingsChannelId, "k2");
    assert.equal(findLeagueById(db, l.id)!.scheduleChannelId, "s1");
    assert.deepEqual(listOpenLeagues(db, GUILD).map((x) => x.id), [l.id]);
    assert.equal(findLeagueForTeam(db, seasonId, teamIds[0]!)?.id, l.id, "bekleyen ligdeki takım");
    assert.equal(findLeagueForTeam(db, seasonId, teamIds[2]!), null);
    startLeague(db, l.id, generateDoubleRoundRobin([teamIds[0]!, teamIds[1]!]), new Date());
    markPosted(db, l.id, 2, null);
    assert.equal(finishLeague(db, l.id), true);
    assert.equal(setLeagueChannels(db, l.id, { scheduleChannelId: "s9" }), false, "bitmiş lig");
    assert.deepEqual(listOpenLeagues(db, GUILD), []);
    assert.equal(findLeagueForTeam(db, seasonId, teamIds[0]!), null, "bitmiş lig sayılmaz");
    fresh = findLeagueById(db, l.id)!;
    assert.equal(fresh.scheduleChannelId, "s1");
  });

  it("lig oluşturur, bekler, takımları sıralı döner", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    assert.equal(l.status, "waiting");
    assert.equal(l.teamCount, 2);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[0], teamIds[1]]);
    assert.equal(listLeagues(db, seasonId).length, 1);
    assert.deepEqual([...teamsInLeagues(db, seasonId).entries()], [[teamIds[0], l.id], [teamIds[1], l.id]]);
  });

  it("sezonda birden çok lig kurulabilir; aynı adı (büyük/küçük harf) ve aynı takımı iki ligde engeller; hata iz bırakmaz", () => {
    league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    assert.throws(() => league("SÜPER LİG", [teamIds[2]!, teamIds[3]!]), LeagueNameTakenError);
    assert.throws(
      () => league("1. Lig", [teamIds[2]!, teamIds[1]!]),
      (err: unknown) => err instanceof TeamAlreadyInLeagueError && err.teamId === teamIds[1],
    );
    assert.equal(listLeagues(db, seasonId).length, 1, "rollback");
    const second = league("1. Lig", [teamIds[2]!, teamIds[3]!]);
    assert.equal(second.status, "waiting");
    assert.equal(listLeagues(db, seasonId).length, 2, "aynı sezonda ikinci lig");
  });

  it("düzenleme: bekleyen ligde takımlar değişir, kendi takımları çakışma sayılmaz, başlamış lig düzenlenmez", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    const input = { name: "Süper Lig", nameKey: "süper lig", teamCount: 3, fixtureChannelId: "cf2", standingsChannelId: "cs", teamIds: [teamIds[1]!, teamIds[2]!, teamIds[3]!] };
    assert.equal(updateLeague(db, l.id, input), true);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[1], teamIds[2], teamIds[3]]);
    assert.equal(findLeagueById(db, l.id)?.fixtureChannelId, "cf2");
    assert.equal(teamsInLeagues(db, seasonId).has(teamIds[0]!), false, "çıkarılan takım serbest");

    league("1. Lig", [teamIds[0]!]);
    assert.throws(
      () => updateLeague(db, l.id, { ...input, teamIds: [teamIds[1]!, teamIds[0]!] }),
      (err: unknown) => err instanceof TeamAlreadyInLeagueError && err.teamId === teamIds[0],
    );
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[1], teamIds[2], teamIds[3]], "rollback: eski takımlar yerinde");

    db.prepare("UPDATE leagues SET status = 'active' WHERE id = ?").run(l.id);
    assert.equal(updateLeague(db, l.id, input), false);
  });

  it("başlatma: waiting → active, fikstür yazılır, ikinci tıklama false; haftalık paylaşım takibi", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!, teamIds[2]!, teamIds[3]!]);
    const fixture = generateDoubleRoundRobin(getLeagueTeamIds(db, l.id));
    const at = new Date("2026-09-20T23:00:00Z");
    assert.equal(startLeague(db, l.id, fixture, at), true);
    assert.equal(startLeague(db, l.id, fixture, at), false, "çift tıklama");
    const fresh = findLeagueById(db, l.id)!;
    assert.equal(fresh.status, "active");
    assert.equal(fresh.nextPostAt, at.toISOString());
    assert.equal(listMatches(db, l.id).length, 12);
    assert.equal(listMatches(db, l.id, 1).length, 2);
    assert.equal(maxRound(db, l.id), 6);

    assert.deepEqual(listLeaguesDueForPost(db, new Date("2026-09-20T22:59:00Z")).map((x) => x.id), []);
    assert.deepEqual(listLeaguesDueForPost(db, at).map((x) => x.id), [l.id]);
    markPosted(db, l.id, 1, new Date("2026-09-21T23:00:00Z"));
    assert.equal(findLeagueById(db, l.id)?.lastPostedRound, 1);
    assert.deepEqual(listLeaguesDueForPost(db, at), []);
    markPosted(db, l.id, 6, null);
    assert.equal(findLeagueById(db, l.id)?.nextPostAt, null);
  });

  // ---------------------------------------------------------- takım kapat / geçir

  function startedLeague() {
    const ids = [teamIds[0]!, teamIds[1]!, teamIds[2]!, teamIds[3]!];
    const l = league("Süper Lig", ids);
    startLeague(db, l.id, generateDoubleRoundRobin(ids), new Date("2026-09-20T23:00:00Z"));
    return { l, ids };
  }
  const forfeitsOf = (leagueId: number) => listMatches(db, leagueId).filter((m) => m.status === "forfeit");

  it("kapatma: sırası gelmiş maçlar hemen hükmen (rakip 3-0), sonrakiler bekler; çift tıklama false", () => {
    const { l, ids } = startedLeague();
    const t = ids[0]!;
    markPosted(db, l.id, 2, new Date()); // 1. ve 2. hafta paylaşıldı
    const r = closeLeagueTeam(db, l.id, t, "admin", 2, 3);
    assert.equal(r.ok, true);
    assert.equal(r.forfeited, 2, "2 haftada 2 maçı vardı");
    assert.equal(closeLeagueTeam(db, l.id, t, "admin", 2, 3).ok, false, "zaten kapalı");
    assert.deepEqual(closedTeamIds(db, l.id), [t]);
    assert.deepEqual(getLeagueTeamIds(db, l.id), ids, "kapalı takım slotunu korur");
    for (const m of forfeitsOf(l.id)) {
      assert.ok(m.round <= 2);
      const mine = m.homeTeamId === t ? m.homeScore : m.awayScore;
      const theirs = m.homeTeamId === t ? m.awayScore : m.homeScore;
      assert.equal(mine, 0);
      assert.equal(theirs, 3);
    }
    assert.equal(listMatches(db, l.id).filter((m) => m.round > 2 && (m.homeTeamId === t || m.awayTeamId === t) && m.status === "scheduled").length, 4, "gelecek maçlar bekliyor");
    // 3. hafta sırası gelince
    assert.equal(forfeitDueMatches(db, l.id, 3, 3), 1);
    assert.equal(forfeitDueMatches(db, l.id, 3, 3), 0, "tekrar çağrı bir şey değiştirmez");
    assert.equal(forfeitsOf(l.id).length, 3);
    // Puan tablosu: rakipler hükmenlerden 3 puan alır, kapalı takım 0
    const rows = computeStandings(ids, listMatches(db, l.id).map((m) => ({ home: m.homeTeamId, away: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, status: m.status })), new Map());
    const closedRow = rows.find((x) => x.teamId === t)!;
    assert.equal(closedRow.points, 0);
    assert.equal(closedRow.played, 3);
    assert.equal(rows.filter((x) => x.teamId !== t).reduce((a, x) => a + x.points, 0), 9);
  });

  it("kapatma: sonucu bildirilmiş (onay bekleyen) maç hükmen yazılmaz; onaylanınca bildirilen skorla oynanmış sayılır", () => {
    const { l, ids } = startedLeague();
    const t = ids[0]!;
    markPosted(db, l.id, 2, new Date());
    const reported = listMatches(db, l.id).find((m) => m.round === 2 && (m.homeTeamId === t || m.awayTeamId === t))!;
    const report = createReport(db, {
      matchId: reported.id,
      leagueId: l.id,
      round: 2,
      homeTeamId: reported.homeTeamId,
      awayTeamId: reported.awayTeamId,
      homeScore: 2,
      awayScore: 1,
      reportedBy: "u4",
      reporterTeamId: reported.homeTeamId === t ? reported.awayTeamId : reported.homeTeamId,
      media: [],
    });
    const r = closeLeagueTeam(db, l.id, t, "admin", 2, 3);
    assert.equal(r.forfeited, 1, "yalnızca bildirilmemiş 1. hafta maçı hükmen");
    assert.equal(listMatches(db, l.id).find((m) => m.id === reported.id)!.status, "scheduled", "bildirilen maç onayı bekler");
    assert.equal(approveReport(db, report.id, "staff"), true);
    const decided = listMatches(db, l.id).find((m) => m.id === reported.id)!;
    assert.deepEqual([decided.status, decided.homeScore, decided.awayScore], ["played", 2, 1]);
  });

  it("iki tarafı da kapalı maç: hükmen ama skorsuz, tabloda sayılmaz", () => {
    const { l, ids } = startedLeague();
    closeLeagueTeam(db, l.id, ids[0]!, "a", 0, 3);
    closeLeagueTeam(db, l.id, ids[1]!, "a", 0, 3);
    const both = listMatches(db, l.id).find((m) => [m.homeTeamId, m.awayTeamId].includes(ids[0]!) && [m.homeTeamId, m.awayTeamId].includes(ids[1]!))!;
    forfeitDueMatches(db, l.id, both.round, 3);
    const after = listMatches(db, l.id).find((m) => m.id === both.id)!;
    assert.equal(after.status, "forfeit");
    assert.equal(after.homeScore, null);
    assert.equal(after.awayScore, null);
  });

  it("geçirme: yeni takım gelecek maçları devralır, geçmiş hükmenler slota bağlı kalır, tablo tek satırda birleşir", () => {
    const { l, ids } = startedLeague();
    const old = ids[0]!;
    const fresh = teamIds[4]!; // havuzdaki 5. takım
    markPosted(db, l.id, 2, new Date());
    closeLeagueTeam(db, l.id, old, "a", 2, 3);
    forfeitDueMatches(db, l.id, 3, 3);
    markPosted(db, l.id, 3, new Date());

    assert.throws(() => replaceLeagueTeam(db, l.id, ids[1]!, fresh, "a", 3), SlotReplaceError, "kapalı olmayan slot");
    const { transferred } = replaceLeagueTeam(db, l.id, old, fresh, "a", 3);
    assert.equal(transferred, 3, "4-5-6. haftalar devredildi");
    assert.throws(() => replaceLeagueTeam(db, l.id, old, teamIds[2]!, "a", 3), SlotReplaceError, "ikinci kez devredilemez");

    const slots = listLeagueSlots(db, l.id);
    assert.equal(slots.find((s) => s.teamId === old)?.status, "replaced");
    assert.equal(slots.find((s) => s.teamId === fresh)?.status, "active");
    assert.equal(slots.find((s) => s.teamId === fresh)?.joinedRound, 4);
    assert.deepEqual(closedTeamIds(db, l.id), []);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [ids[1], ids[2], ids[3], fresh]);
    assert.equal(teamsInLeagues(db, seasonId).get(old), l.id, "eski takım havuza dönmez");

    const ms = listMatches(db, l.id);
    assert.equal(ms.filter((m) => m.round > 3 && (m.homeTeamId === old || m.awayTeamId === old)).length, 0);
    assert.equal(ms.filter((m) => m.round <= 3 && (m.homeTeamId === old || m.awayTeamId === old) && m.status === "forfeit").length, 3);
    assert.equal(ms.filter((m) => m.homeTeamId === fresh || m.awayTeamId === fresh).length, 3);

    const alias = slotAliases(db, l.id);
    assert.deepEqual([...alias], [[old, fresh]]);
    const owner = (id: number) => alias.get(id) ?? id;
    const rows = computeStandings(getLeagueTeamIds(db, l.id), ms.map((m) => ({ home: owner(m.homeTeamId), away: owner(m.awayTeamId), homeScore: m.homeScore, awayScore: m.awayScore, status: m.status })), new Map());
    assert.equal(rows.length, 4, "tabloda 4 satır (eski takım ayrı satır değil)");
    assert.equal(rows.find((x) => x.teamId === fresh)?.played, 3, "yeni takım eski slotun 3 hükmenini devraldı");
    assert.equal(forfeitDueMatches(db, l.id, 4, 3), 0, "yeni takımın maçı hükmen olmaz");
  });

  it("zincir devir: A→B→C çözümlenir", () => {
    const { l, ids } = startedLeague();
    const a = ids[0]!;
    const bTeam = teamIds[4]!;
    closeLeagueTeam(db, l.id, a, "x", 0, 3);
    replaceLeagueTeam(db, l.id, a, bTeam, "x", 0);
    closeLeagueTeam(db, l.id, bTeam, "x", 1, 3);
    // C: yeni bir onaylı takım
    const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
    for (let i = 0; i < 4; i++) {
      const pl = insertPending(db, { guildId: GUILD, discordUserId: `z${i}`, gameName: `Z${i}`, gameId: `#z${i}`, avatarPath: "x" });
      approve(db, pl.id, "s");
      roster.push({ playerId: pl.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
    }
    const c = createApplication(db, { seasonId, guildId: GUILD, name: "Takım C", nameKey: "takım c", logoPath: "l", submittedBy: "z0", roster });
    approveApplication(db, c.id, "s");
    replaceLeagueTeam(db, l.id, bTeam, c.id, "x", 1);
    const alias = slotAliases(db, l.id);
    assert.equal(alias.get(a), c.id);
    assert.equal(alias.get(bTeam), c.id);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [ids[1], ids[2], ids[3], c.id]);
  });
});

