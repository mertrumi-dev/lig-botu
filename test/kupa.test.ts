import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  TeamInOtherCupError,
  advanceMatchday,
  cupGroups,
  findCupById,
  finishCup,
  getOrCreateCup,
  listCupMatches,
  listCupTeams,
  openKnockoutRound,
  setCupFormat,
  setCupGroups,
  setCupMatchResult,
  setCupTeamsFromLeague,
  startCup,
  teamsInCups,
} from "../src/db/cups.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague } from "../src/db/leagues.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage, renderCupGroupsImage } from "../src/gorsel/kupa.ts";
import {
  decidingLegTied,
  drawGroups,
  drawKnockout,
  groupFixtures,
  matchdayCount,
  nextRoundTies,
  parsePenalties,
  qualifiers,
  tieOutcome,
  validateFormat,
  type CupFormat,
  type GroupStanding,
} from "../src/kupa/format.ts";
import { buildCupCardButtons, buildFormatModal, buildResultModal, type CupCardState } from "../src/kupa/panel.ts";
import { currentRound, cupQualifiers, editableMatches, groupStageDone, roundDone } from "../src/kupa/state.ts";
import { setLevel } from "../src/logger.ts";
import type { StandingRow } from "../src/lig/standings.ts";

const fmt = (o: Partial<{ groupCount: string; groupSize: string; advance: string; bestExtra: string; legs: 1 | 2 }> = {}) =>
  validateFormat({ groupCount: "4", groupSize: "4", advance: "2", bestExtra: "0", legs: 1, ...o });

/** Deterministik rastgele (testlerde kura tekrarlanabilir olsun). */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return s / 2 ** 31;
  };
}

describe("kupa formatı", () => {
  it("toplam çıkan 2/4/8/16 olmalı; en iyi sıradakiler grup sayısından az", () => {
    const ok = fmt();
    assert.ok(ok.ok && ok.value.groupCount === 4 && ok.value.advancePerGroup === 2);
    assert.equal(fmt({ advance: "3" }).ok, false, "4×3=12 → tur yok");
    const thirds = fmt({ groupCount: "6", advance: "2", bestExtra: "4" }); // 12 + 4 = 16
    assert.ok(thirds.ok && thirds.value.bestExtra === 4);
    assert.equal(fmt({ groupCount: "4", advance: "1", bestExtra: "4" }).ok, false, "en iyi ikinciler = grup sayısı olamaz");
    assert.equal(fmt({ advance: "4" }).ok, false, "gruptaki herkes çıkamaz");
    assert.equal(fmt({ groupCount: "0" }).ok, false);
    assert.equal(fmt({ groupSize: "9" }).ok, false);
    assert.equal(fmt({ groupCount: "1", groupSize: "4", advance: "2" }).ok, true, "tek grup → final");
    const blank = fmt({ bestExtra: "" });
    assert.ok(blank.ok && blank.value.bestExtra === 0, "boş = 0");
  });

  it("kura: her grupta tam S takım; fikstür tek maçta S-1, rövanşlıda 2(S-1) maç günü", () => {
    const f = (fmt() as { value: CupFormat }).value;
    const ids = Array.from({ length: 16 }, (_, i) => i + 1);
    const g = drawGroups(ids, f, seeded(3));
    const sizes = new Map<number, number>();
    for (const n of g.values()) sizes.set(n, (sizes.get(n) ?? 0) + 1);
    assert.deepEqual([...sizes.values()], [4, 4, 4, 4]);
    assert.throws(() => drawGroups(ids.slice(1), f));

    const groups = new Map<number, number[]>();
    for (const [t, n] of g) groups.set(n, [...(groups.get(n) ?? []), t]);
    const single = groupFixtures(groups, 1);
    assert.equal(single.length, 4 * 6);
    assert.equal(Math.max(...single.map((x) => x.matchday)), matchdayCount(4, 1));
    const double = groupFixtures(groups, 2);
    assert.equal(double.length, 4 * 12);
    assert.equal(Math.max(...double.map((x) => x.matchday)), matchdayCount(4, 2));
    // her maç gününde her takım bir kez oynar
    for (let d = 1; d <= 6; d++) {
      const teams = double.filter((x) => x.matchday === d).flatMap((x) => [x.home, x.away]);
      assert.equal(new Set(teams).size, 16);
    }
    assert.equal(matchdayCount(3, 1), 3, "tek sayıda takımda bay günü");
  });
});

const row = (teamId: number, points: number, goalDiff = 0, goalsFor = 0): StandingRow => ({
  teamId, played: 3, won: 0, drawn: 0, lost: 0, goalsFor, goalsAgainst: goalsFor - goalDiff, goalDiff, points, forfeitLosses: 0, unreported: 0,
});

describe("elemeye çıkanlar ve eleme kurası", () => {
  const names = new Map(Array.from({ length: 24 }, (_, i) => [i + 1, `T${i + 1}`]));
  // 3 grup; her gruptan 2 + en iyi 2 üçüncü = 8 (çeyrek final)
  const standings: GroupStanding[] = [
    { groupNo: 1, rows: [row(1, 9), row(2, 6), row(3, 4, 1), row(4, 0)] },
    { groupNo: 2, rows: [row(5, 7), row(6, 6), row(7, 4, 3), row(8, 1)] },
    { groupNo: 3, rows: [row(9, 9, 5), row(10, 4), row(11, 3), row(12, 1)] },
  ];
  const f: CupFormat = { groupCount: 3, groupSize: 4, groupLegs: 1, advancePerGroup: 2, bestExtra: 2 };

  it("sıra: birinciler (iyiden kötüye), ikinciler, en iyi üçüncüler", () => {
    const q = qualifiers(standings, f, names);
    assert.deepEqual(q.map((x) => x.teamId), [9, 1, 5, 2, 6, 10, 7, 3]);
    assert.deepEqual(q.slice(-2).map((x) => x.place), [3, 3]);
  });

  it("kura: üst torba alt torbayla, aynı gruptan eşleşme yok, rövanş üst torbadakinin evinde", () => {
    const q = qualifiers(standings, f, names);
    const top = new Set(q.slice(0, 4).map((x) => x.teamId));
    const groupOf = new Map(q.map((x) => [x.teamId, x.groupNo]));
    for (let s = 1; s < 30; s++) {
      const ties = drawKnockout(q, "qf", seeded(s));
      assert.equal(ties.length, 4);
      assert.equal(new Set(ties.flatMap((t) => [t.first, t.second])).size, 8);
      for (const t of ties) {
        assert.ok(top.has(t.second) && !top.has(t.first), "1. maç alt torbadakinin evinde");
        assert.notEqual(groupOf.get(t.first), groupOf.get(t.second), "aynı gruptan eşleşme");
      }
    }
    const final = drawKnockout(q.slice(0, 2), "final", seeded(1));
    assert.deepEqual(final, [{ tieNo: 1, first: 9, second: 1 }], "final tek maç; ev sahibi üst torba");
    assert.deepEqual(nextRoundTies([1, 2, 3, 4]), [{ tieNo: 1, first: 1, second: 2 }, { tieNo: 2, first: 3, second: 4 }]);
  });

  it("eşleşme sonucu: toplam skor, eşitlikte penaltı (bitiren maçta)", () => {
    const leg = (leg: number, home: number, away: number, hs: number | null, as: number | null, ph: number | null = null, pa: number | null = null) => ({ leg, home, away, homeScore: hs, awayScore: as, penHome: ph, penAway: pa });
    assert.deepEqual(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, null, null)], 2), { aggFirst: 2, aggSecond: 1, complete: false, winner: null, needsPenalties: false });
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 3, 0)], 2).winner, 2);
    const tied = tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 1, 0)], 2);
    assert.equal(tied.winner, null);
    assert.equal(tied.needsPenalties, true);
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 1, 0, 5, 4)], 2).winner, 2, "penaltıyı rövanşın ev sahibi kazandı");
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 0, 0, 3, 4)], 1).winner, 2, "final tek maç penaltı");
    assert.equal(decidingLegTied(1, [leg(1, 1, 2, 2, 1)], { home: 2, homeScore: 1, awayScore: 0 }), true);
    assert.equal(decidingLegTied(1, [leg(1, 1, 2, 2, 1)], { home: 2, homeScore: 0, awayScore: 0 }), false);
    assert.deepEqual(parsePenalties("4-3"), [4, 3]);
    assert.equal(parsePenalties("3-3"), null);
    assert.equal(parsePenalties("abc"), null);
  });
});

const GUILD = "2000";

describe("kupa veritabanı ve akış", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  let leagueId: number;
  const teamIds: number[] = [];

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-kupa-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 3).id;
    let u = 0;
    for (let t = 0; t < 9; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      for (let i = 0; i < 2; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `k${u}`, gameName: `K${u}`, gameId: `#k${u}`, avatarPath: "x" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : "c2" });
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Kulüp ${t}`, nameKey: `kulüp ${t}`, logoPath: "l", submittedBy: "k0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
    }
    leagueId = createLeague(db, { guildId: GUILD, seasonId, name: "Süper Lig", nameKey: "süper lig", teamCount: 8, fixtureChannelId: "f", standingsChannelId: "s", createdBy: "o", teamIds: teamIds.slice(0, 8) }).id;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => db.exec("DELETE FROM cups;"));

  it("sezonda her kupadan bir tane; takım tek kupada; takımın ligi kaydedilir", () => {
    const ucl = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "o" });
    assert.equal(getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "x" }).id, ucl.id);
    const uel = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "uel", createdBy: "o" });
    assert.ok(setCupTeamsFromLeague(db, ucl.id, leagueId, teamIds.slice(0, 4)));
    assert.throws(() => setCupTeamsFromLeague(db, uel.id, leagueId, [teamIds[0]!]), TeamInOtherCupError);
    assert.equal(listCupTeams(db, uel.id).length, 0, "hata olunca hiçbir şey yazılmaz");
    assert.ok(setCupTeamsFromLeague(db, uel.id, null, [teamIds[8]!]));
    assert.deepEqual(listCupTeams(db, ucl.id).map((t) => t.sourceLeagueId), [leagueId, leagueId, leagueId, leagueId]);
    assert.equal(listCupTeams(db, uel.id)[0]!.sourceLeagueId, null);
    // yeniden seçim kümeyi değiştirir
    assert.ok(setCupTeamsFromLeague(db, ucl.id, leagueId, teamIds.slice(2, 4)));
    assert.equal(teamsInCups(db, seasonId).size, 3);
  });

  it("tam akış: format → kura → başlat → grup sonuçları → eleme kurası → final → şampiyon", () => {
    const cup0 = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "o" });
    // 2 grup × 4, her gruptan 2 → 4 takım: yarı final
    const f = (validateFormat({ groupCount: "2", groupSize: "4", advance: "2", bestExtra: "0", legs: 1 }) as { value: CupFormat }).value;
    assert.ok(setCupFormat(db, cup0.id, f));
    setCupTeamsFromLeague(db, cup0.id, leagueId, teamIds.slice(0, 8));
    assert.ok(setCupGroups(db, cup0.id, drawGroups(teamIds.slice(0, 8), f, seeded(7))));
    // format değişirse kura sıfırlanır
    assert.ok(setCupFormat(db, cup0.id, f));
    assert.equal(cupGroups(db, cup0.id).size, 0);
    setCupGroups(db, cup0.id, drawGroups(teamIds.slice(0, 8), f, seeded(7)));

    const fixtures = groupFixtures(cupGroups(db, cup0.id), 1);
    assert.ok(startCup(db, cup0.id, fixtures));
    assert.equal(startCup(db, cup0.id, fixtures), false, "çift tıklama");
    assert.equal(setCupTeamsFromLeague(db, cup0.id, leagueId, []), false, "başlamış kupada takım değişmez");
    let cup = findCupById(db, cup0.id)!;
    assert.equal(cup.status, "group");
    assert.equal(cup.currentMatchday, 1);
    assert.equal(editableMatches(db, cup).length, 4, "yalnızca 1. maç günü");

    // tüm grup maçları: ev sahibi 2-0 kazanır
    for (let d = 1; d <= 3; d++) {
      for (const m of listCupMatches(db, cup.id, "group").filter((x) => x.matchday === d)) assert.ok(setCupMatchResult(db, m.id, { home: 2, away: 0, penHome: null, penAway: null, by: "s" }));
      if (d < 3) {
        assert.ok(advanceMatchday(db, cup.id, d));
        assert.equal(advanceMatchday(db, cup.id, d), false, "aynı günden iki kez ilerlenmez");
      }
      cup = findCupById(db, cup.id)!;
    }
    assert.ok(groupStageDone(db, cup));
    const q = cupQualifiers(db, cup);
    assert.equal(q.length, 4);
    assert.deepEqual(q.map((x) => x.place), [1, 1, 2, 2]);

    const sf = drawKnockout(q, "sf", seeded(2));
    assert.ok(openKnockoutRound(db, cup.id, "sf", sf, 2, "group"));
    assert.equal(openKnockoutRound(db, cup.id, "sf", sf, 2, "group"), false);
    cup = findCupById(db, cup.id)!;
    assert.equal(cup.status, "knockout");
    let round = currentRound(db, cup)!;
    assert.equal(round.stage, "sf");
    assert.equal(round.ties.length, 2);
    assert.equal(round.ties[0]!.legs.length, 2);
    assert.equal(editableMatches(db, cup).length, 4);

    // 1. eşleşme: 1-1 / 1-1 → penaltı rövanşın ev sahibine; 2. eşleşme: 3-0 / 0-1 → ilk takım
    const [t1, t2] = round.ties;
    setCupMatchResult(db, t1!.legs[0]!.id, { home: 1, away: 1, penHome: null, penAway: null, by: "s" });
    setCupMatchResult(db, t1!.legs[1]!.id, { home: 1, away: 1, penHome: null, penAway: null, by: "s" });
    setCupMatchResult(db, t2!.legs[0]!.id, { home: 3, away: 0, penHome: null, penAway: null, by: "s" });
    setCupMatchResult(db, t2!.legs[1]!.id, { home: 1, away: 0, penHome: null, penAway: null, by: "s" });
    round = currentRound(db, cup)!;
    assert.equal(roundDone(round), false, "penaltı girilmeden eşleşme bitmez");
    setCupMatchResult(db, t1!.legs[1]!.id, { home: 1, away: 1, penHome: 5, penAway: 3, by: "s" });
    round = currentRound(db, cup)!;
    assert.ok(roundDone(round));
    const winners = round.ties.map((t) => t.outcome.winner!);
    assert.deepEqual(winners, [t1!.second, t2!.first]);

    assert.ok(openKnockoutRound(db, cup.id, "final", nextRoundTies(winners), 1, "knockout"));
    cup = findCupById(db, cup.id)!;
    round = currentRound(db, cup)!;
    assert.equal(round.stage, "final");
    assert.equal(round.ties[0]!.legs.length, 1);
    assert.equal(editableMatches(db, cup).length, 1, "yarı final sonuçları kilitli");
    setCupMatchResult(db, round.ties[0]!.legs[0]!.id, { home: 0, away: 2, penHome: null, penAway: null, by: "s" });
    round = currentRound(db, cup)!;
    assert.equal(round.ties[0]!.outcome.winner, winners[1]);
    assert.ok(finishCup(db, cup.id, winners[1]!));
    assert.equal(finishCup(db, cup.id, winners[1]!), false);
    cup = findCupById(db, cup.id)!;
    assert.equal(cup.status, "finished");
    assert.equal(cup.championTeamId, winners[1]);
    assert.equal(editableMatches(db, cup).length, 0);
    assert.equal(setCupMatchResult(db, round.ties[0]!.legs[0]!.id, { home: 1, away: 0, penHome: null, penAway: null, by: "s" }), false, "bitmiş kupada sonuç değişmez");
  });
});

describe("kupa paneli", () => {
  const base = { id: 1, guildId: "g", seasonId: 1, kind: "ucl" as const, channelId: null, currentMatchday: 0, liveGroupsMessageId: null, liveBracketMessageId: null, championTeamId: null, createdBy: "o", startedAt: null, finishedAt: null };
  const state: CupCardState = { seasonNumber: 1, teams: [], activeLeagues: [], matchdays: 0, matchdayProgress: null, groupsDone: false, round: null, championName: null };
  const ids = (rows: ReturnType<typeof buildCupCardButtons>) => rows.flatMap((r) => r.toJSON().components.map((c) => c as { custom_id: string; disabled?: boolean }));

  it("kurulumda kura ve başlat koşullar sağlanınca açılır", () => {
    const f: CupFormat = { groupCount: 1, groupSize: 2, groupLegs: 1, advancePerGroup: 1, bestExtra: 0 };
    let b = ids(buildCupCardButtons({ ...base, status: "setup", format: null }, state));
    assert.deepEqual(b.map((c) => c.custom_id), ["kupa:takim:1", "kupa:format:1", "kupa:kanal:1", "kupa:kura:1", "kupa:baslat:1"]);
    assert.ok(b[3]!.disabled && b[4]!.disabled);
    const teams = [{ id: 1, name: "A", groupNo: 1, leagueName: null }, { id: 2, name: "B", groupNo: 1, leagueName: null }];
    b = ids(buildCupCardButtons({ ...base, status: "setup", format: { ...f, groupSize: 2, advancePerGroup: 1 }, channelId: "c" }, { ...state, teams }));
    assert.ok(!b[3]!.disabled && !b[4]!.disabled);
    b = ids(buildCupCardButtons({ ...base, status: "knockout", format: f }, { ...state, round: { stage: "final", done: 1, total: 1 } }));
    assert.deepEqual(b.map((c) => c.custom_id), ["kupa:sonuc:1", "kupa:ilerle:1", "kupa:kanal:1", "kupa:yenile:1"]);
    assert.ok(!b[1]!.disabled);
  });

  it("formlar Discord sınırları içinde (en fazla 5 alan); penaltı alanı yalnızca bitiren maçta", () => {
    const modal = buildFormatModal({ ...base, status: "setup", format: null }).toJSON();
    assert.equal(modal.components.length, 5);
    const m = { id: 9, cupId: 1, stage: "qf" as const, groupNo: null, matchday: null, tieNo: 1, leg: 1, homeTeamId: 1, awayTeamId: 2, homeScore: null, awayScore: null, penHome: null, penAway: null, status: "scheduled" as const, resultMessageId: null };
    assert.equal(buildResultModal(m, "A", "B", false).toJSON().components.length, 2);
    assert.equal(buildResultModal({ ...m, leg: 2 }, "A", "B", true).toJSON().components.length, 3);
  });
});

describe("kupa görselleri", () => {
  const team = (name: string) => ({ name, logoPath: null });
  const isPng = (b: Buffer) => b.subarray(1, 4).toString() === "PNG";

  it("gruplar, fikstür, eleme ağacı ve şampiyon çizilir", async () => {
    const r = (n: string, p: number) => ({ team: team(n), played: 3, won: 1, drawn: 0, lost: 2, goalDiff: -1, points: p });
    assert.ok(isPng(await renderCupGroupsImage({ cupName: "Şampiyonlar Ligi", seasonNumber: 1, chip: "UCL", groups: [{ letter: "A", rows: [r("Aslan", 9), r("Kartal", 6), r("Boğa", 3), r("Çita", 0)] }, { letter: "B", rows: [r("X", 4), r("Y", 4), r("Z", 4), r("W", 4)] }, { letter: "C", rows: [r("Q", 1)] }], advance: 2, bestExtra: 1, note: "" })));
    assert.ok(isPng(await renderCupFixtureImage({ cupName: "Avrupa Ligi", seasonNumber: 1, title: "Avrupa Ligi", chip: "UEL", rows: [{ tag: "A", tagSmall: "GRUP", home: team("Aslan"), away: team("Kartal"), score: "2 - 1" }, { tag: "1", tagSmall: "RÖVANŞ", home: team("Boğa"), away: team("Çita"), score: null, sub: "PEN 4-3" }], note: "" })));
    const tie = { first: team("Aslan"), second: team("Kartal"), aggFirst: 3, aggSecond: 2, detail: "1-0 · 2-2", winner: "first" as const };
    const empty = { first: null, second: null, aggFirst: null, aggSecond: null, detail: "", winner: null };
    assert.ok(isPng(await renderBracketImage({ cupName: "Konferans Ligi", seasonNumber: 1, chip: "UKL", rounds: [{ label: "Çeyrek Final", ties: [tie, tie, tie, tie] }, { label: "Yarı Final", ties: [tie, empty] }, { label: "Final", ties: [empty] }], note: "" })));
    assert.ok(isPng(await renderCupChampionImage({ cupName: "Şampiyonlar Ligi", seasonNumber: 1, team: team("Aslan"), finalLine: "Final: Aslan 2 - 1 Kartal", path: ["Yarı Final · Boğa · toplam 3-2"], roster: [{ name: "Ali", avatarPath: null, captain: true }, { name: "Veli", avatarPath: null, captain: false }] })));
  });
});
