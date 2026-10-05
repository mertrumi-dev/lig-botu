import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  TeamInOtherCupError,
  cupGroups,
  cupLeague,
  findCupById,
  finishCup,
  getOrCreateCup,
  listCupMatches,
  listCupTeams,
  openKnockoutRound,
  setCupFormat,
  setCupGroups,
  setCupTieWinner,
  setCupTeamsFromLeague,
  startCup,
  teamsInCups,
} from "../src/db/cups.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { activeCompetitionsForTeam, createLeague, findLeagueById, listLeagues, listOpenLeagues, markPosted, setLeagueChannels, type League } from "../src/db/leagues.ts";
import { maxRound } from "../src/db/matches.ts";
import { cupRoundLabel, isCupKnockoutMatch, roundChip } from "../src/kupa/label.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { approveReport, createReport, rescheduleForReplay } from "../src/db/reports.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage, renderCupGroupsImage } from "../src/gorsel/kupa.ts";
import {
  drawGroups,
  drawKnockout,
  groupFixtures,
  matchdayCount,
  nextRoundTies,
  goldenGoalProblem,
  qualifiers,
  tieOutcome,
  validateFormat,
  type CupFormat,
  type GroupStanding,
} from "../src/kupa/format.ts";
import { CUP_CHANNEL_GROUPS, buildCupCardButtons, buildCupChannelsModal, buildFormatModal, buildWinnerPicker, missingCupChannels, type CupCardState } from "../src/kupa/panel.ts";
import { currentRound, cupGroupStandings, cupQualifiers, groupStageDone, cupGoldenGoalProblem, cupStageClosed, roundDone, undecidedTies } from "../src/kupa/state.ts";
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

  it("eşleşme sonucu: toplam skor; penaltı yok, eşitlikte yalnızca yetkili seçimi", () => {
    const leg = (leg: number, home: number, away: number, hs: number | null, as: number | null, w: number | null = null) => ({ leg, home, away, homeScore: hs, awayScore: as, decidedWinner: w });
    assert.deepEqual(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, null, null)], 2), { aggFirst: 2, aggSecond: 1, complete: false, winner: null, needsDecision: false });
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 3, 0)], 2).winner, 2);
    const tied = tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 1, 0)], 2);
    assert.equal(tied.winner, null);
    assert.equal(tied.needsDecision, true);
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1), leg(2, 2, 1, 1, 0, 2)], 2).winner, 2, "yetkili rövanşın ev sahibini seçti");
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 0, 0, 7)], 1).winner, null, "eşleşmede olmayan takım seçilemez");
    assert.equal(tieOutcome(1, 2, [leg(1, 1, 2, 2, 1, 2)], 1).winner, 1, "skor belliyse seçim yok sayılır");
  });

  it("altın gol: eşleşmeyi bitiren maç toplamı eşitleyemez", () => {
    assert.match(goldenGoalProblem(1, 1, 1, null)!, /altın gol/, "final / tek maç berabere olamaz");
    assert.equal(goldenGoalProblem(1, 2, 1, null), null);
    // 1. maç: 1 evde 2-1 kazandı; rövanşta ev sahibi 2
    const first = { home: 1, homeScore: 2, awayScore: 1 };
    assert.match(goldenGoalProblem(2, 1, 0, first)!, /toplamda \*\*2-2\*\*/, "rövanş 1-0 → toplam 2-2");
    assert.equal(goldenGoalProblem(2, 0, 0, first), null, "rövanş berabere olabilir, toplam eşit değilse");
    assert.equal(goldenGoalProblem(2, 2, 0, first), null);
    assert.equal(goldenGoalProblem(2, 1, 0, { home: 1, homeScore: null, awayScore: null }), null, "1. maç bilinmiyorsa kontrol yok");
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

  /** Yetkili onayının maça yazdığı sonuç (mac.ts → approveReport aynı alanları yazar). */
  const play = (matchId: number, home: number, away: number, unreported = false) =>
    db.prepare("UPDATE matches SET home_score = ?, away_score = ?, status = 'played', unreported = ? WHERE id = ?").run(home, away, unreported ? 1 : 0, matchId);

  it("kupanın lig satırı: lig listelerinde görünmez, kanalları kendine ait; takım hem ligde hem kupada oynar", () => {
    const ucl = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "o" });
    const uel = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "uel", createdBy: "o" });
    assert.notEqual(ucl.leagueId, uel.leagueId, "her kupanın kendi lig satırı (kanalları)");
    const cl = cupLeague(db, ucl);
    assert.equal(cl.cupId, ucl.id);
    assert.equal(cl.name, "Şampiyonlar Ligi");
    assert.equal(cl.status, "waiting");
    assert.deepEqual(listLeagues(db, seasonId).map((l) => l.id), [leagueId], "kupa satırı lig listesinde yok");
    assert.ok(!listOpenLeagues(db, GUILD).some((l) => l.cupId !== null));

    assert.ok(missingCupChannels(cl).length >= 6, "kanallar ayarlanmadan başlatılamaz");
    assert.ok(setLeagueChannels(db, cl.id, { fixtureChannelId: "fx", standingsChannelId: "st", resultReviewChannelId: "rv", resultsChannelId: "rs", scheduleChannelId: "sc", dailyMatchesChannelId: "dm" }));
    assert.deepEqual(missingCupChannels(cupLeague(db, ucl)), [], "duyuru isteğe bağlı");
    assert.equal(cupLeague(db, uel).fixtureChannelId, "", "diğer kupanın kanalları ayrı");

    // Lig aktif + kupa aktif: takımın iki yarışması da görünür.
    db.prepare("UPDATE leagues SET status = 'active' WHERE id = ?").run(leagueId);
    setCupTeamsFromLeague(db, ucl.id, leagueId, [teamIds[0]!, teamIds[1]!]);
    const f: CupFormat = { groupCount: 1, groupSize: 2, groupLegs: 1, advancePerGroup: 1, bestExtra: 0 };
    setCupFormat(db, ucl.id, f);
    setCupGroups(db, ucl.id, new Map([[teamIds[0]!, 1], [teamIds[1]!, 1]]));
    assert.ok(startCup(db, ucl.id, groupFixtures(cupGroups(db, ucl.id), 1), 2, new Date("2026-10-04T23:00:00Z")));
    assert.deepEqual(activeCompetitionsForTeam(db, seasonId, teamIds[0]!).map((l) => l.id), [leagueId, ucl.leagueId]);
    assert.deepEqual(activeCompetitionsForTeam(db, seasonId, teamIds[5]!).map((l) => l.id), [leagueId]);
    db.prepare("UPDATE leagues SET status = 'waiting' WHERE id = ?").run(leagueId);
  });

  it("tam akış: format → kura → başlat (maçlar lig motorunda) → grup sonuçları → eleme günleri → penaltı → final → şampiyon", () => {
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
    const first = new Date("2026-10-04T23:00:00Z");
    assert.ok(startCup(db, cup0.id, fixtures, 8, first));
    assert.equal(startCup(db, cup0.id, fixtures, 8, first), false, "çift tıklama");
    assert.equal(setCupTeamsFromLeague(db, cup0.id, leagueId, []), false, "başlamış kupada takım değişmez");
    let cup = findCupById(db, cup0.id)!;
    let league: League = cupLeague(db, cup);
    assert.equal(cup.status, "group");
    assert.equal(league.status, "active");
    assert.equal(league.nextPostAt, first.toISOString(), "1. maç günü 02:00 döngüsünde atılır");
    assert.equal(maxRound(db, league.id), 3, "maç günü = hafta");
    assert.equal(cupRoundLabel(db, league.id, 2), "GRUP · 2. MAÇ GÜNÜ");
    assert.equal(roundChip(db, leagueId, 2), "2. HAFTA", "ligde etiket değişmez");

    // tüm grup maçları: ev sahibi 2-0; biri bildirilmedi (0-0, puansız)
    const groupMs = listCupMatches(db, cup.id, "group");
    assert.equal(groupMs.length, 12);
    assert.equal(groupStageDone(db, cup), false);
    groupMs.forEach((m, k) => (k === 0 ? play(m.id, 0, 0, true) : play(m.id, 2, 0)));
    assert.ok(groupStageDone(db, cup));
    const unreportedTeam = groupMs[0]!.homeTeamId;
    const st = cupGroupStandings(db, cup).flatMap((g) => g.rows).find((r) => r.teamId === unreportedTeam)!;
    assert.equal(st.unreported, 1, "bildirilmeyen maç puansız");
    const q = cupQualifiers(db, cup);
    assert.equal(q.length, 4);

    // Grup günleri bitti: döngü durur; eleme açılınca kaldığı günden devam eder.
    markPosted(db, league.id, 3, null);
    const sf = drawKnockout(q, "sf", seeded(2));
    const resume = new Date("2026-10-07T23:00:00Z");
    assert.ok(openKnockoutRound(db, cup.id, "sf", sf, 2, "group", resume));
    assert.equal(openKnockoutRound(db, cup.id, "sf", sf, 2, "group", resume), false);
    cup = findCupById(db, cup.id)!;
    league = cupLeague(db, cup);
    assert.equal(cup.status, "knockout");
    assert.equal(league.nextPostAt, resume.toISOString());
    assert.equal(maxRound(db, league.id), 5, "1. maçlar 4. gün, rövanşlar 5. gün");
    assert.equal(cupRoundLabel(db, league.id, 4), "YARI FİNAL · 1. MAÇ");
    assert.equal(cupRoundLabel(db, league.id, 5), "YARI FİNAL · RÖVANŞ");
    let round = currentRound(db, cup)!;
    assert.equal(round.stage, "sf");
    assert.equal(round.ties.length, 2);
    assert.equal(round.ties[0]!.legs.length, 2);
    assert.ok(isCupKnockoutMatch(db, round.ties[0]!.legs[0]!.id), "elemede erteleme yok");
    assert.equal(isCupKnockoutMatch(db, groupMs[1]!.id), false);

    // 1. eşleşme: 1-1 / 0-0 bildirilmedi → yetkili rövanşın ev sahibini seçer; 2. eşleşme: 3-0 / 1-0
    const [t1, t2] = round.ties;
    assert.equal(cupGoldenGoalProblem(db, t1!.legs[0]!.id, 1, 1), null, "1. maç berabere olabilir");
    play(t1!.legs[0]!.id, 1, 1);
    assert.ok(cupGoldenGoalProblem(db, t1!.legs[1]!.id, 1, 1), "rövanş toplamı eşitleyemez");
    assert.ok(cupGoldenGoalProblem(db, t1!.legs[1]!.id, 0, 0));
    assert.equal(cupGoldenGoalProblem(db, t1!.legs[1]!.id, 2, 1), null);
    assert.equal(cupGoldenGoalProblem(db, groupMs[1]!.id, 1, 1), null, "grup maçı berabere biter");
    play(t1!.legs[1]!.id, 0, 0);
    play(t2!.legs[0]!.id, 3, 0);
    play(t2!.legs[1]!.id, 1, 0);
    round = currentRound(db, cup)!;
    assert.equal(roundDone(round), false, "berabere kalan eşleşmede turu geçen seçilmeden tur bitmez");
    assert.deepEqual(undecidedTies(db, cup).map((t) => t.tieNo), [t1!.tieNo], "yalnızca berabere kalan eşleşme");
    assert.equal(setCupTieWinner(db, t1!.legs[1]!.id, 999_999), false, "eşleşmede olmayan takım seçilemez");
    assert.ok(setCupTieWinner(db, t1!.legs[1]!.id, t1!.second));
    round = currentRound(db, cup)!;
    assert.ok(roundDone(round));
    const winners = round.ties.map((t) => t.outcome.winner!);
    assert.deepEqual(winners, [t1!.second, t2!.first]);

    assert.ok(openKnockoutRound(db, cup.id, "final", nextRoundTies(winners), 1, "knockout", resume));
    cup = findCupById(db, cup.id)!;
    round = currentRound(db, cup)!;
    assert.equal(round.stage, "final");
    assert.equal(round.ties[0]!.legs.length, 1);
    assert.equal(cupRoundLabel(db, cupLeague(db, cup).id, 6), "FİNAL");
    assert.ok(cupGoldenGoalProblem(db, round.ties[0]!.legs[0]!.id, 1, 1), "final berabere bitemez");
    play(round.ties[0]!.legs[0]!.id, 0, 2);
    round = currentRound(db, cup)!;
    assert.equal(round.ties[0]!.outcome.winner, winners[1]);
    assert.ok(finishCup(db, cup.id, winners[1]!));
    assert.equal(finishCup(db, cup.id, winners[1]!), false);
    cup = findCupById(db, cup.id)!;
    assert.equal(cup.status, "finished");
    assert.equal(cup.championTeamId, winners[1]);
    assert.equal(cupLeague(db, cup).status, "finished", "lig satırı kapanır, günlük paylaşım durur");
    assert.equal(cupLeague(db, cup).nextPostAt, null);
    assert.equal(setCupTieWinner(db, t1!.legs[1]!.id, t1!.first), false, "bitmiş kupada seçim değişmez");
    assert.equal(findLeagueById(db, leagueId)!.status, "waiting", "asıl lige dokunulmaz");
  });

  it("altın gol: kopma kararıyla rövanş gününe kayan 1. maç da toplamı eşitleyemez; normal sırada ve hükmen rövanşta kontrol yok", () => {
    const cup0 = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "o" });
    const f = (validateFormat({ groupCount: "2", groupSize: "4", advance: "2", bestExtra: "0", legs: 1 }) as { value: CupFormat }).value;
    setCupFormat(db, cup0.id, f);
    setCupTeamsFromLeague(db, cup0.id, leagueId, teamIds.slice(0, 8));
    setCupGroups(db, cup0.id, drawGroups(teamIds.slice(0, 8), f, seeded(7)));
    assert.ok(startCup(db, cup0.id, groupFixtures(cupGroups(db, cup0.id), 1), 8, new Date("2026-10-04T23:00:00Z")));
    let cup = findCupById(db, cup0.id)!;
    for (const m of listCupMatches(db, cup.id, "group")) play(m.id, 2, 0);
    const league = cupLeague(db, cup);
    markPosted(db, league.id, 3, null);
    assert.ok(openKnockoutRound(db, cup.id, "sf", drawKnockout(cupQualifiers(db, cup), "sf", seeded(2)), 2, "group", new Date("2026-10-07T23:00:00Z")));
    cup = findCupById(db, cup.id)!;
    const [t1, t2] = currentRound(db, cup)!.ties;
    const report = (m: { id: number; homeTeamId: number; awayTeamId: number }, round: number, home: number, away: number, interruption: "none" | "unfinished" = "none") =>
      createReport(db, { matchId: m.id, leagueId: league.id, round, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: home, awayScore: away, reportedBy: "c", reporterTeamId: m.homeTeamId, media: [], interruption });

    // 1. maç koptu (tamamlanamadı) → Tekrar Oynatılsın → rövanş gününe (5) kayar; rövanş önce bildirilir: 1-1.
    const [leg1, leg2] = t1!.legs;
    assert.equal(rescheduleForReplay(db, report(leg1!, 4, 1, 0, "unfinished").id, 5), 5);
    const rovans = report(leg2!, 5, 1, 1);
    assert.equal(cupGoldenGoalProblem(db, leg2!.id, 1, 1), null, "1. maçın skoru yokken rövanş kontrol edilemez");
    assert.ok(cupGoldenGoalProblem(db, leg1!.id, 1, 1), "rövanş onay beklerken: 1. maç toplamı eşitleyemez");
    assert.equal(cupGoldenGoalProblem(db, leg1!.id, 2, 1), null);
    assert.ok(approveReport(db, rovans.id, "staff"));
    assert.ok(cupGoldenGoalProblem(db, leg1!.id, 1, 1), "rövanş onaylıyken de");
    assert.equal(cupGoldenGoalProblem(db, leg1!.id, 0, 1), null);

    // Normal sıra (1. maç 4. günde): rövanşın skoru bilinse de 1. maç eskisi gibi kontrol edilmez (geç onay / düzeltme).
    const [o1, o2] = t2!.legs;
    report(o2!, 5, 1, 1);
    assert.equal(cupGoldenGoalProblem(db, o1!.id, 1, 1), null);
    db.prepare("UPDATE matches SET play_round = 5 WHERE id = ?").run(o1!.id);
    assert.ok(cupGoldenGoalProblem(db, o1!.id, 1, 1), "rövanş gününe kayınca kontrol edilir");
    // Rövanş hükmenle bittiyse (bekleyen bildirim kalsa da) 1. maça kontrol yok: eşitlikte yetkili turu geçeni seçer.
    db.prepare("UPDATE matches SET status = 'forfeit', home_score = 3, away_score = 0 WHERE id = ?").run(o2!.id);
    assert.equal(cupGoldenGoalProblem(db, o1!.id, 1, 1), null, "kalan bildirimin 1-1'i sayılmaz");
  });

  it("aşama kilidi: grup sonuçları eleme kurası çekilince, eleme sonuçları sonraki tur açılınca ya da kupa bitince değiştirilemez", () => {
    const cup0 = getOrCreateCup(db, { guildId: GUILD, seasonId, kind: "ucl", createdBy: "o" });
    const f = (validateFormat({ groupCount: "2", groupSize: "4", advance: "2", bestExtra: "0", legs: 1 }) as { value: CupFormat }).value;
    setCupFormat(db, cup0.id, f);
    setCupTeamsFromLeague(db, cup0.id, leagueId, teamIds.slice(0, 8));
    setCupGroups(db, cup0.id, drawGroups(teamIds.slice(0, 8), f, seeded(7)));
    assert.ok(startCup(db, cup0.id, groupFixtures(cupGroups(db, cup0.id), 1), 8, new Date("2026-10-04T23:00:00Z")));
    let cup = findCupById(db, cup0.id)!;
    const groupMs = listCupMatches(db, cup.id, "group");
    for (const m of groupMs) play(m.id, 2, 0);
    assert.equal(cupStageClosed(db, groupMs[0]!.id), false, "kura çekilene kadar grup açık (itiraz / geri alma olur)");
    assert.equal(cupStageClosed(db, 999_999), false, "kupa maçı değil");

    markPosted(db, cupLeague(db, cup).id, 3, null);
    assert.ok(openKnockoutRound(db, cup.id, "sf", drawKnockout(cupQualifiers(db, cup), "sf", seeded(2)), 2, "group", new Date("2026-10-07T23:00:00Z")));
    cup = findCupById(db, cup.id)!;
    assert.equal(cupStageClosed(db, groupMs[0]!.id), true, "kura çekildi: grup kilitli");
    const sf = currentRound(db, cup)!.ties;
    assert.equal(cupStageClosed(db, sf[0]!.legs[0]!.id), false, "yarı final sürüyor");

    for (const t of sf) {
      play(t.legs[0]!.id, 2, 0);
      play(t.legs[1]!.id, 0, 1);
    }
    const winners = currentRound(db, cup)!.ties.map((t) => t.outcome.winner!);
    assert.ok(openKnockoutRound(db, cup.id, "final", nextRoundTies(winners), 1, "knockout", new Date("2026-10-09T23:00:00Z")));
    cup = findCupById(db, cup.id)!;
    assert.equal(cupStageClosed(db, sf[0]!.legs[1]!.id), true, "final açıldı: yarı final kilitli");
    const final = currentRound(db, cup)!.ties[0]!.legs[0]!;
    assert.equal(cupStageClosed(db, final.id), false);
    play(final.id, 1, 0);
    assert.ok(finishCup(db, cup.id, winners[0]!));
    assert.equal(cupStageClosed(db, final.id), true, "kupa bitti");
  });
});

describe("kupa paneli", () => {
  const base = { id: 1, guildId: "g", seasonId: 1, kind: "ucl" as const, leagueId: 5, liveGroupsMessageId: null, liveBracketMessageId: null, championTeamId: null, createdBy: "o", startedAt: null, finishedAt: null };
  const league = {
    fixtureChannelId: "", standingsChannelId: "", resultReviewChannelId: null, resultsChannelId: null, scheduleChannelId: null, dailyMatchesChannelId: null, announceChannelId: null,
    nextPostAt: null, lastPostedRound: 0,
  } as unknown as League;
  const ready = { ...league, fixtureChannelId: "a", standingsChannelId: "b", resultReviewChannelId: "c", resultsChannelId: "d", scheduleChannelId: "e", dailyMatchesChannelId: "f" } as League;
  const state: CupCardState = { seasonNumber: 1, league, teams: [], activeLeagues: [], matchdays: 0, dayProgress: null, groupsDone: false, round: null, decisionsNeeded: 0, championName: null };
  const ids = (rows: ReturnType<typeof buildCupCardButtons>) => rows.flatMap((r) => r.toJSON().components.map((c) => c as { custom_id: string; disabled?: boolean }));

  it("kurulumda kura ve başlat koşullar (takım, kura, zorunlu kanallar) sağlanınca açılır", () => {
    const f: CupFormat = { groupCount: 1, groupSize: 2, groupLegs: 1, advancePerGroup: 1, bestExtra: 0 };
    let b = ids(buildCupCardButtons({ ...base, status: "setup", format: null }, state));
    assert.deepEqual(b.map((c) => c.custom_id), ["kupa:takim:1", "kupa:format:1", "kupa:kanal:1:tablo", "kupa:kanal:1:mac", "kupa:kura:1", "kupa:baslat:1"]);
    assert.ok(b[4]!.disabled && b[5]!.disabled);
    const teams = [{ id: 1, name: "A", groupNo: 1, leagueName: null }, { id: 2, name: "B", groupNo: 1, leagueName: null }];
    b = ids(buildCupCardButtons({ ...base, status: "setup", format: f }, { ...state, teams }));
    assert.ok(!b[4]!.disabled && b[5]!.disabled, "kanallar eksikken başlatılamaz");
    b = ids(buildCupCardButtons({ ...base, status: "setup", format: f }, { ...state, teams, league: ready }));
    assert.ok(!b[5]!.disabled);
    b = ids(buildCupCardButtons({ ...base, status: "knockout", format: f }, { ...state, league: ready, round: { stage: "final", done: 1, total: 1 } }));
    assert.deepEqual(b.map((c) => c.custom_id), ["kupa:kazanan:1", "kupa:ilerle:1", "kupa:simdi:1", "kupa:yenile:1", "kupa:kanal:1:tablo", "kupa:kanal:1:mac"]);
    assert.ok(!b[1]!.disabled);
    assert.ok(b[2]!.disabled, "sıradaki gün yokken şimdi at kapalı");
  });

  it("formlar Discord sınırları içinde (en fazla 5 alan)", () => {
    assert.equal(buildFormatModal({ ...base, status: "setup", format: null }).toJSON().components.length, 5);
    for (const g of Object.keys(CUP_CHANNEL_GROUPS) as Array<keyof typeof CUP_CHANNEL_GROUPS>) {
      const n = buildCupChannelsModal({ ...base, status: "setup", format: null }, ready, g).toJSON().components.length;
      assert.ok(n >= 1 && n <= 5, `${g}: ${n} alan`);
    }
    const m = { id: 9, cupId: 1, stage: "qf" as const, groupNo: null, round: 5, playRound: 5, tieNo: 1, leg: 2, homeTeamId: 1, awayTeamId: 2, homeScore: 0, awayScore: 0, decidedWinner: 2, status: "played" as const, unreported: true };
    const picker = buildWinnerPicker({ ...base, status: "knockout", format: null }, [{ last: m, first: 2, second: 1, agg: "toplam 1-1", winner: 2 }], new Map([[1, "A"], [2, "B"]]));
    const opts = (picker.components[0]!.toJSON().components[0] as { options: Array<{ value: string; label: string; description: string }> }).options;
    assert.deepEqual(opts.map((o) => o.value), ["9:2", "9:1"]);
    assert.equal(opts[0]!.label, "B geçer");
    assert.match(opts[0]!.description, /seçili/);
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
