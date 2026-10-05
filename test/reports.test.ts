import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, findActiveLeagueForTeam, findLeagueById, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import {
  MatchClosedError,
  ReportExistsError,
  applyResultDeadline,
  approveReport,
  createReport,
  findReportByMatch,
  listMedia,
  listReportTeams,
  listStats,
  markStatsSubmitted,
  rescheduleForReplay,
  revokeApproval,
  setOpponentConfirm,
  teamGoalsEntered,
  updateReportScore,
  upsertStat,
} from "../src/db/reports.ts";
import { createDispute, decideDispute, deleteOpenDispute, DisputeExistsError, findDisputeById, findOpenDisputeByReport, listDisputeMedia, listOpenDisputes } from "../src/db/disputes.ts";
import { findMatchById, listMatchesPlayedIn, maxRound } from "../src/db/matches.ts";
import { openScheduling, resolveForfeit } from "../src/db/scheduling.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication, getRoster } from "../src/db/teams.ts";
import { closeBlockers } from "../src/lig/archive.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { computeStandings } from "../src/lig/standings.ts";
import { FORFEIT_SCORE } from "../src/lig/validation.ts";
import { setLevel } from "../src/logger.ts";
import { isImageType, isVideoType, mediaExtension, ownGoals, parseScore, parseStat, replayRound } from "../src/mac/validation.ts";
import { teamStatsBlock } from "../src/mac/view.ts";

const GUILD = "1000";

describe("maç sonucu doğrulama", () => {
  it("skor biçimleri", () => {
    assert.deepEqual(parseScore("5-2"), { ok: true, value: [5, 2] });
    assert.deepEqual(parseScore(" 5 - 2 "), { ok: true, value: [5, 2] });
    assert.deepEqual(parseScore("0:0"), { ok: true, value: [0, 0] });
    assert.equal(parseScore("5").ok, false);
    assert.equal(parseScore("a-b").ok, false);
    assert.equal(parseScore("100-0").ok, false);
  });
  it("istatistik sayıları: boş = 0, 0-99", () => {
    assert.deepEqual(parseStat("", "Gol"), { ok: true, value: 0 });
    assert.deepEqual(parseStat("3", "Gol"), { ok: true, value: 3 });
    assert.equal(parseStat("-1", "Gol").ok, false);
    assert.equal(parseStat("x", "Gol").ok, false);
    assert.equal(parseStat("100", "Gol").ok, false);
  });
  it("dosya türleri ve uzantı", () => {
    assert.equal(isImageType("image/png"), true);
    assert.equal(isImageType("video/mp4"), false);
    assert.equal(isVideoType("video/mp4"), true);
    assert.equal(isVideoType("video/quicktime; codecs=x"), true);
    assert.equal(isVideoType("image/png"), false);
    assert.equal(mediaExtension("image/jpeg", "a.png"), "jpg");
    assert.equal(mediaExtension(null, "clip.MOV"), "mov");
    assert.equal(mediaExtension(null, "noext"), "bin");
  });
  it("KK = skor - girilen gol, negatif olmaz", () => {
    assert.equal(ownGoals(5, 4), 1);
    assert.equal(ownGoals(2, 2), 0);
    assert.equal(ownGoals(1, 3), 0);
  });
  it("tekrar oynatılsın haftası: maçın oynandığı hafta esas; sıradaki paylaşılacak hafta; kayacak hafta yoksa null", () => {
    assert.equal(replayRound(1, 1, 6), 2, "aynı hafta karar: bir sonraki hafta (eskisi gibi)");
    assert.equal(replayRound(1, 2, 6), 3, "karar ertesi gün (2. hafta paylaşılmış): saat ayarlaması açılmış haftaya değil 3. haftaya");
    assert.equal(replayRound(5, 5, 6), 6);
    assert.equal(replayRound(6, 6, 6), null, "5. haftadan ertelenip son haftaya kaymış maç: var olmayan 7. haftaya atılmaz");
    assert.equal(replayRound(5, 6, 6), null, "son hafta paylaşıldıktan sonraki karar");
  });
});

describe("maç sonucu bildirimleri", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const teamIds: number[] = [];
  let leagueId: number;

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-reports-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    let u = 0;
    for (let t = 0; t < 4; t++) {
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
    db.exec("DELETE FROM disputes; DELETE FROM match_reports; DELETE FROM matches; DELETE FROM league_teams; DELETE FROM leagues;");
    const l = createLeague(db, {
      guildId: GUILD, seasonId, name: "Süper Lig", nameKey: "süper lig", teamCount: 4,
      fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds,
    });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), new Date());
    markPosted(db, l.id, 1, new Date());
    leagueId = l.id;
  });

  function round1Match() {
    return listMatches(db, leagueId, 1)[0]!;
  }
  function report(m = round1Match(), home = 5, away = 2) {
    return createReport(db, {
      matchId: m.id, leagueId, round: m.round, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId,
      homeScore: home, awayScore: away, reportedBy: "cap", reporterTeamId: m.homeTeamId,
      media: [{ kind: "half1", path: "results/1/h1.png" }, { kind: "half2", path: "results/1/h2.png" }, { kind: "video", path: "results/1/v1.mp4" }],
    });
  }

  it("onay geri alma: maç yeniden oynanmamış (skorsuz), bildirim yeniden bekler; yeniden onaylanabilir; iki kez olmaz", () => {
    const m = round1Match();
    const r = report(m, 4, 1);
    assert.equal(revokeApproval(db, r.id), false, "bekleyen bildirimin onayı geri alınamaz");
    assert.equal(approveReport(db, r.id, "staff"), true);
    assert.equal(listMatches(db, leagueId, 1).find((x) => x.id === m.id)?.status, "played");
    assert.equal(revokeApproval(db, r.id), true);
    const back = listMatches(db, leagueId, 1).find((x) => x.id === m.id)!;
    assert.equal(back.status, "scheduled");
    assert.deepEqual([back.homeScore, back.awayScore], [null, null]);
    assert.equal(findReportByMatch(db, m.id)?.status, "pending");
    assert.equal(revokeApproval(db, r.id), false, "ikinci kez olmaz");
    assert.equal(updateReportScore(db, r.id, 2, 2), true, "skor yeniden düzeltilebilir");
    assert.equal(approveReport(db, r.id, "staff2"), true);
    const again = listMatches(db, leagueId, 1).find((x) => x.id === m.id)!;
    assert.deepEqual([again.status, again.homeScore, again.awayScore], ["played", 2, 2]);
    assert.equal(applyResultDeadline(db, leagueId, 1), 1, "bildirimi olan maç 0-0 yazılmaz, diğeri yazılır");
  });

  it("rakip teyidi: onayla / farklı skor; yalnızca bekleyen bildirimde", () => {
    const r = report();
    assert.equal(setOpponentConfirm(db, r.id, "capB", "confirmed", null), true);
    assert.equal(findReportByMatch(db, r.matchId)?.opponentConfirm, "confirmed");
    assert.equal(setOpponentConfirm(db, r.id, "capB", "disputed", [2, 2]), true);
    const d = findReportByMatch(db, r.matchId)!;
    assert.deepEqual([d.opponentConfirm, d.disputedHomeScore, d.disputedAwayScore, d.confirmedBy], ["disputed", 2, 2, "capB"]);
    approveReport(db, r.id, "staff");
    assert.equal(setOpponentConfirm(db, r.id, "capB", "confirmed", null), false, "onaylı bildirimde değişmez");
  });

  it("skor düzeltilince rakip teyidi sıfırlanır (aynı skor yazılırsa kalır); onaylı bildirim düzeltilmez", () => {
    const r = report(round1Match(), 3, 1);
    setOpponentConfirm(db, r.id, "capB", "confirmed", null);
    assert.equal(updateReportScore(db, r.id, 3, 1), true);
    assert.equal(findReportByMatch(db, r.matchId)?.opponentConfirm, "confirmed", "skor aynı: teyit kalır");
    assert.equal(updateReportScore(db, r.id, 2, 1), true);
    const fixed = findReportByMatch(db, r.matchId)!;
    assert.deepEqual([fixed.homeScore, fixed.awayScore, fixed.opponentConfirm, fixed.confirmedBy], [2, 1, null, null], "eski skorun teyidi yeni skoru onaylamış sayılmaz");
    setOpponentConfirm(db, r.id, "capB", "disputed", [1, 1]);
    assert.equal(updateReportScore(db, r.id, 2, 0), true);
    const d = findReportByMatch(db, r.matchId)!;
    assert.deepEqual([d.opponentConfirm, d.confirmedBy, d.disputedHomeScore, d.disputedAwayScore], [null, null, null, null]);
    approveReport(db, r.id, "staff");
    assert.equal(updateReportScore(db, r.id, 1, 0), false, "onaylı bildirim düzeltilmez");
    assert.deepEqual([findReportByMatch(db, r.matchId)?.homeScore, findReportByMatch(db, r.matchId)?.awayScore], [2, 0]);
  });

  it("kopma: tekrar oynatılsın → bildirim silinir, maç sıradaki haftaya kayar; onaylı bildirimde olmaz", () => {
    const m = round1Match();
    const r = createReport(db, { matchId: m.id, leagueId, round: 1, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: 1, awayScore: 0, reportedBy: "c", reporterTeamId: m.homeTeamId, media: [], interruption: "unfinished" });
    assert.equal(findReportByMatch(db, m.id)?.interruption, "unfinished");
    assert.equal(rescheduleForReplay(db, r.id, 2), 2);
    assert.equal(findReportByMatch(db, m.id), null);
    const fresh = findMatchById(db, m.id)!;
    assert.deepEqual([fresh.status, fresh.playRound, fresh.round], ["scheduled", 2, 1]);
    assert.equal(rescheduleForReplay(db, r.id, 2), null, "silinmiş bildirim");
    const r2 = createReport(db, { matchId: m.id, leagueId, round: 2, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: 1, awayScore: 0, reportedBy: "c", reporterTeamId: m.homeTeamId, media: [] });
    approveReport(db, r2.id, "staff");
    assert.equal(rescheduleForReplay(db, r2.id, 3), null, "onaylı bildirimde tekrar yok");
  });

  it("kopma kararı gecikirse maç geçmiş haftaya değil sıradaki paylaşılacak haftaya alınır, o haftanın saat ayarlamasına girer", () => {
    const m = round1Match();
    const r = createReport(db, { matchId: m.id, leagueId, round: 1, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: 1, awayScore: 0, reportedBy: "c", reporterTeamId: m.homeTeamId, media: [], interruption: "unfinished" });
    markPosted(db, leagueId, 3, new Date()); // yetkili kararı 2. ve 3. hafta paylaşıldıktan sonra
    const week = replayRound(findMatchById(db, m.id)!.playRound, 3, maxRound(db, leagueId));
    assert.equal(week, 4);
    assert.equal(rescheduleForReplay(db, r.id, week!), 4);
    assert.ok(listMatchesPlayedIn(db, leagueId, 4).some((x) => x.id === m.id), "4. haftanın maçları arasında");
    assert.ok(openScheduling(db, leagueId, 4, new Date()).includes(m.id), "4. hafta paylaşılınca saat ayarlaması açılır");
  });

  it("itiraz: bildirim başına tek açık itiraz; karar bir kez; açık itirazlar lig bazında listelenir", () => {
    const r = report();
    approveReport(db, r.id, "staff");
    const d = createDispute(db, { reportId: r.id, matchId: r.matchId, leagueId, teamId: r.awayTeamId, openedBy: "capB", kind: "skor", description: "skor 5-2 değil 4-2", mediaPaths: ["disputes/1/k1.png", "disputes/1/k2.png"] });
    assert.equal(d.status, "open");
    assert.deepEqual(listDisputeMedia(db, d.id), ["disputes/1/k1.png", "disputes/1/k2.png"]);
    assert.equal(findOpenDisputeByReport(db, r.id)?.id, d.id);
    assert.throws(() => createDispute(db, { reportId: r.id, matchId: r.matchId, leagueId, teamId: r.homeTeamId, openedBy: "capA", kind: "skor", description: "x", mediaPaths: [] }), DisputeExistsError);
    assert.equal(listOpenDisputes(db, leagueId).length, 1);
    assert.equal(decideDispute(db, d.id, "staff", "rejected", "kanıt yetersiz"), true);
    assert.equal(decideDispute(db, d.id, "staff", "resolved", "x"), false, "ikinci karar yok");
    assert.equal(listOpenDisputes(db, leagueId).length, 0);
    assert.equal(findOpenDisputeByReport(db, r.id), null);
  });

  it("kartı hiçbir kanala gönderilemeyen itiraz kanıtlarıyla silinir, yeniden açılabilir; karara bağlanmış itiraz silinmez", () => {
    const r = report();
    approveReport(db, r.id, "staff");
    const input = { reportId: r.id, matchId: r.matchId, leagueId, teamId: r.awayTeamId, openedBy: "capB", kind: "skor", description: "x", mediaPaths: ["disputes/1/k1.mp4"] };
    const d = createDispute(db, input);
    assert.equal(deleteOpenDispute(db, d.id), true);
    assert.equal(findDisputeById(db, d.id), null);
    assert.deepEqual(listDisputeMedia(db, d.id), [], "kanıt satırları da silinir");
    assert.equal(listOpenDisputes(db, leagueId).length, 0, "sonuç 'itirazlı' kalmaz, lig kapanışını kilitlemez");
    const again = createDispute(db, input);
    assert.equal(decideDispute(db, again.id, "staff", "rejected", "kanıt yetersiz"), true);
    assert.equal(deleteOpenDispute(db, again.id), false, "karara bağlanmış itiraz silinmez");
    assert.equal(findDisputeById(db, again.id)?.status, "rejected");
  });

  it("takımın aktif ligi bulunur", () => {
    assert.equal(findActiveLeagueForTeam(db, seasonId, teamIds[0]!)?.id, leagueId);
    assert.equal(findActiveLeagueForTeam(db, seasonId, 9999), null);
  });

  it("bildirim oluşur: iki takım satırı, kanıt dosyaları; aynı maç için ikinci bildirim engellenir", () => {
    const m = round1Match();
    const r = report(m);
    assert.equal(r.status, "pending");
    assert.deepEqual(listReportTeams(db, r.id).map((t) => [t.teamId, t.submittedAt]), [[m.homeTeamId, null], [m.awayTeamId, null]]);
    assert.equal(listMedia(db, r.id).length, 3);
    assert.throws(() => report(m), ReportExistsError);
    assert.equal(findReportByMatch(db, m.id)?.id, r.id);
  });

  it("istatistik: üzerine yazma, sıfırlar siler, gol toplamı takım skoruyla sınırlı, KK hesabı", () => {
    const m = round1Match();
    const r = report(m, 5, 2);
    const roster = getRoster(db, m.homeTeamId);
    const [x, y] = [roster[0]!.playerId, roster[1]!.playerId];
    upsertStat(db, r.id, m.homeTeamId, x, 3, 1, 0);
    upsertStat(db, r.id, m.homeTeamId, y, 1, 3, 0);
    assert.equal(teamGoalsEntered(db, r.id, m.homeTeamId), 4);
    assert.equal(teamGoalsEntered(db, r.id, m.homeTeamId, x), 1, "x hariç");
    const block = teamStatsBlock(5, listStats(db, r.id, m.homeTeamId), undefined);
    assert.match(block, /P0.*3 gol, 1 asist/);
    assert.match(block, /KK.*1 gol/);
    assert.match(block, /Tamam/);
    upsertStat(db, r.id, m.homeTeamId, x, 2, 1, 1); // üzerine yaz
    assert.equal(listStats(db, r.id, m.homeTeamId).find((s) => s.playerId === x)?.goals, 2);
    upsertStat(db, r.id, m.homeTeamId, y, 0, 0, 0); // sil
    assert.equal(listStats(db, r.id, m.homeTeamId).length, 1);
    assert.equal(listStats(db, r.id).length, 1, "rakip takımın satırı yok");
    assert.equal(markStatsSubmitted(db, r.id, m.homeTeamId, "cap"), true);
    assert.equal(markStatsSubmitted(db, r.id, m.homeTeamId, "cap"), false, "ikinci kez tamam denemez");
    assert.doesNotMatch(teamStatsBlock(5, listStats(db, r.id, m.homeTeamId), listReportTeams(db, r.id)[0]), /Tamam/);
  });

  it("skor düzeltme yalnızca beklerken; onay maçı played yapar ve puan tablosuna işler; ikinci onay false", () => {
    const m = round1Match();
    const r = report(m, 5, 2);
    assert.equal(updateReportScore(db, r.id, 4, 2), true);
    assert.equal(approveReport(db, r.id, "staff"), true);
    assert.equal(approveReport(db, r.id, "staff2"), false);
    assert.equal(updateReportScore(db, r.id, 9, 9), false);
    const played = listMatches(db, leagueId, 1).find((x) => x.id === m.id)!;
    assert.equal(played.status, "played");
    assert.equal(played.homeScore, 4);
    assert.equal(played.awayScore, 2);
    const rows = computeStandings(teamIds, listMatches(db, leagueId).map((x) => ({ home: x.homeTeamId, away: x.awayTeamId, homeScore: x.homeScore, awayScore: x.awayScore, status: x.status })), new Map());
    assert.equal(rows.find((x) => x.teamId === m.homeTeamId)?.points, 3);
    assert.equal(rows.find((x) => x.teamId === m.awayTeamId)?.points, 0);
  });

  it("başka yoldan sonuçlanan maç: hükmenin / süre sonu 0-0'ın üzerine onay yazılmaz, sonradan bildirim kaydedilmez, kapanışı kilitlemez", () => {
    const [m1, m2] = listMatches(db, leagueId, 1) as [ReturnType<typeof round1Match>, ReturnType<typeof round1Match>];
    // Bildirim onay beklerken maç hükmenle biter (ör. rakip gelmedi talebi onaylandı).
    const r = report(m1, 1, 2);
    openScheduling(db, leagueId, 1, new Date(Date.now() + 3600_000));
    assert.equal(resolveForfeit(db, m1.id, m1.awayTeamId, null, FORFEIT_SCORE), true);
    assert.equal(approveReport(db, r.id, "staff"), false, "hükmenin üzerine yazılmaz");
    const f = findMatchById(db, m1.id)!;
    assert.deepEqual([f.status, f.homeScore, f.awayScore], ["forfeit", FORFEIT_SCORE, 0]);
    assert.equal(findReportByMatch(db, m1.id)?.status, "pending", "bildirim onaylanmış sayılmaz");
    // 02:00 yarışı: süre sonu 0-0 yazıldıktan sonra gelen bildirim kaydedilmez.
    assert.equal(applyResultDeadline(db, leagueId, 1), 1);
    assert.throws(() => report(m2, 3, 0), MatchClosedError);
    assert.equal(findReportByMatch(db, m2.id), null);
    assert.equal(findMatchById(db, m2.id)?.unreported, true);
    // Kapanış: sonuçlanmış maçın bekleyen bildirimi engel değil; oynanmamış maçınki engel.
    assert.ok(!closeBlockers(db, findLeagueById(db, leagueId)!).some((b) => b.includes("onay bekliyor")));
    report(listMatches(db, leagueId, 2)[0]!, 1, 0);
    assert.ok(closeBlockers(db, findLeagueById(db, leagueId)!).includes("1 sonuç bildirimi onay bekliyor."));
  });

  it("onay maçın 'bildirilmedi' işaretini kaldırır (puan tablosuna normal işlenir)", () => {
    const m = round1Match();
    const r = report(m, 3, 0);
    db.prepare("UPDATE matches SET unreported = 1 WHERE id = ?").run(m.id);
    assert.equal(approveReport(db, r.id, "staff"), true);
    const played = findMatchById(db, m.id)!;
    assert.deepEqual([played.status, played.homeScore, played.awayScore, played.unreported], ["played", 3, 0, false]);
  });

  it("süre sonu: bildirilmemiş maçlar 0-0, bekleyen bildirim dokunulmaz, tekrar çağrı sıfır", () => {
    const [m1, m2] = listMatches(db, leagueId, 1) as [ReturnType<typeof round1Match>, ReturnType<typeof round1Match>];
    report(m1, 3, 1); // bekleyen bildirim
    assert.equal(applyResultDeadline(db, leagueId, 1), 1, "yalnızca bildirimsiz maç");
    const after = new Map(listMatches(db, leagueId, 1).map((x) => [x.id, x]));
    assert.equal(after.get(m1.id)?.status, "scheduled", "bekleyen bildirim onayı bekler");
    assert.equal(after.get(m2.id)?.status, "played");
    assert.equal(after.get(m2.id)?.homeScore, 0);
    assert.equal(after.get(m2.id)?.awayScore, 0);
    assert.equal(applyResultDeadline(db, leagueId, 1), 0);
    assert.equal(applyResultDeadline(db, leagueId, 2), 2, "2. hafta sırası gelince onun maçları");
  });
});
