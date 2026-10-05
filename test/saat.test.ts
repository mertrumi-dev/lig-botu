import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { ComponentType } from "discord.js";
import { openDatabase, type Database } from "../src/db/index.ts";
import { addMakeupDay, createLeague, findLeagueById, getLeagueTeamIds, markPosted, postNow, startLeague } from "../src/db/leagues.ts";
import { NoShowExistsError, contestClaim, createClaim, decideClaim, findOpenClaimByMatch } from "../src/db/noshow.ts";
import { findMatchById, listMatches, listMatchesPlayedIn } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { applyResultDeadline } from "../src/db/reports.ts";
import {
  SchedulingError,
  acceptProposal,
  addProposal,
  findScheduling,
  listDueScheduling,
  listOpenScheduling,
  listProposals,
  openScheduling,
  openSchedulingFor,
  resolveAuto,
  resolveExpired,
  resolveForfeit,
  resolveMutualPostpone,
  resolvePostpone,
  requestPostpone,
  rightsUsed,
  setStaffTime,
  undoForfeit,
  undoPostpone,
} from "../src/db/scheduling.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { FORFEIT_SCORE } from "../src/lig/validation.ts";
import { setLevel } from "../src/logger.ts";
import {
  SAAT_FIELDS,
  buildCaptainPanel,
  buildNoShowModal,
  buildProposalMessage,
  buildThreadClosing,
  buildThreadOpening,
  canAct,
  noShowAvailable,
  statusLine,
  turnTeamId,
  type MatchView,
} from "../src/saat/view.ts";
import { roundClosed } from "../src/saat/deadline.ts";
import { loadMatchView } from "../src/saat/state.ts";
import type { AppContext } from "../src/discord/types.ts";
import {
  EXTEND_BY_MS,
  EXTEND_WITHIN_MS,
  PROPOSALS_PER_TEAM,
  TIME_OPTIONS,
  decideSettlement,
  formatTime,
  kickoffAt,
  middleTime,
  parseTimeOption,
  scheduleDeadline,
  NOSHOW_WAIT_MIN,
  NOSHOW_WAIT_MS,
} from "../src/saat/time.ts";

const GUILD = "1000";

describe("saat kuralları (saf)", () => {
  it("saat seçenekleri 20:00–02:00, 15 dk, 25 seçenek (Discord sınırı)", () => {
    assert.equal(TIME_OPTIONS.length, 25);
    assert.equal(formatTime(TIME_OPTIONS[0]!), "20:00");
    assert.equal(formatTime(180), "23:00");
    assert.equal(formatTime(255), "00:15");
    assert.equal(formatTime(TIME_OPTIONS.at(-1)!), "02:00");
    assert.equal(parseTimeOption("180"), 180);
    assert.equal(parseTimeOption("181"), null, "listede olmayan değer");
    assert.equal(parseTimeOption(undefined), null);
  });
  it("ortası 15 dakikaya aşağı yuvarlanır", () => {
    assert.equal(formatTime(middleTime(180, 270)), "23:45", "23:00 – 00:30");
    assert.equal(formatTime(middleTime(180, 195)), "23:00", "23:00 – 23:15 → 23:07 → 23:00");
    assert.equal(formatTime(middleTime(0, 360)), "23:00");
    assert.equal(middleTime(180, 180), 180);
  });
  it("süre: paylaşım gününün 20:00'si (TR); geç paylaşımda ertesi gün, ama sıradaki paylaşımı geçmez", () => {
    // 02:00 TR = 23:00Z önceki gün → aynı TR gününün 20:00'si = 17:00Z
    assert.equal(scheduleDeadline(new Date("2026-09-19T23:00:00Z"), null).toISOString(), "2026-09-20T17:00:00.000Z");
    // 00:55 TR (test kadansı) → aynı gün 17:00Z
    assert.equal(scheduleDeadline(new Date("2026-09-19T21:55:00Z"), null).toISOString(), "2026-09-20T17:00:00.000Z");
    // 21:00 TR'de (telafi) paylaşım: ertesi 20:00 ama sıradaki hafta 02:00'de → 02:00
    assert.equal(scheduleDeadline(new Date("2026-09-20T18:00:00Z"), new Date("2026-09-20T23:00:00Z")).toISOString(), "2026-09-20T23:00:00.000Z");
    assert.equal(scheduleDeadline(new Date("2026-09-20T18:00:00Z"), null).toISOString(), "2026-09-21T17:00:00.000Z");
  });
  it("kesin saat: süre gününün 20:00'si + dakika (uzatılmış 20:30 sürede de taban 20:00)", () => {
    assert.equal(kickoffAt("2026-09-20T17:00:00.000Z", 180).toISOString(), "2026-09-20T20:00:00.000Z", "23:00 TR");
    assert.equal(kickoffAt("2026-09-20T17:30:00.000Z", 360).toISOString(), "2026-09-20T23:00:00.000Z", "02:00 TR ertesi gün");
  });
  it("karar: teklif yok → süre doldu; tek taraf → cevapsız hükmen; iki taraf → ilk tekliflerin ortası", () => {
    assert.deepEqual(decideSettlement([], 1, 2), { kind: "expired" });
    assert.deepEqual(decideSettlement([{ teamId: 1, timeMin: 180 }], 1, 2), { kind: "forfeit", loserTeamId: 2 });
    assert.deepEqual(decideSettlement([{ teamId: 2, timeMin: 180 }, { teamId: 2, timeMin: 200 }], 1, 2), { kind: "forfeit", loserTeamId: 1 });
    assert.deepEqual(
      decideSettlement([{ teamId: 1, timeMin: 180 }, { teamId: 2, timeMin: 270 }, { teamId: 1, timeMin: 60 }], 1, 2),
      { kind: "auto", timeMin: 225 },
      "sonraki teklifler değil, ilkler",
    );
  });
  it("haftanın süresi bitti mi: sıradaki hafta atıldı / atılıyor, son hafta / kupa turu kapandı (sıradaki paylaşım yok) ya da lig bitti", () => {
    const open = { status: "active", lastPostedRound: 3, nextPostAt: "2026-10-06T23:00:00.000Z" } as const;
    const now = new Date("2026-10-06T21:00:00.000Z"); // 00:00 TR, hafta sürüyor
    assert.equal(roundClosed(open, 3, now), false, "hafta sürüyor");
    assert.equal(roundClosed(open, 3, new Date("2026-10-06T23:00:00.000Z")), true, "02:00 geldi: kapanış sürüyor");
    assert.equal(roundClosed(open, 2, now), true, "sıradaki hafta atılmış");
    assert.equal(roundClosed({ ...open, nextPostAt: null }, 3, now), true, "son hafta / kupa turu kapandı");
    assert.equal(roundClosed({ ...open, status: "finished" }, 3, now), true, "lig bitti");
  });
});

describe("sıra kuralı (görünüm)", () => {
  const ref = (id: number) => ({ id, name: `T${id}`, roleId: null, captainIds: [`c${id}`] });
  const rights = { proposalsUsed: 0, forfeitUsed: 0, postponeUsed: 0 };
  const view = (proposals: Array<{ teamId: number; timeMin: number }>): MatchView => ({
    leagueName: "L",
    match: { id: 1, leagueId: 1, round: 1, half: 1, homeTeamId: 1, awayTeamId: 2, homeScore: null, awayScore: null, status: "scheduled", playRound: 1, unreported: false },
    scheduling: { matchId: 1, leagueId: 1, playRound: 1, status: "open", deadlineAt: "2026-09-20T17:00:00.000Z", timeMin: null, resolvedTeamId: null, resolvedBy: null, resolvedAt: null, messageChannelId: null, messageId: null, threadId: null, resultMessageId: null, postponeRequestedBy: null, postponeRequestedAt: null, postponeRequestedUser: null, staffSet: false },
    proposals: proposals.map((p, i) => ({ id: i + 1, matchId: 1, teamId: p.teamId, timeMin: p.timeMin, proposedBy: "u", createdAt: "x" })),
    home: ref(1),
    away: ref(2),
    rights: { home: rights, away: rights },
    isPostponed: false,
    canPostpone: true,
    reportExists: false,
    noShowClaimOpen: false,
  });
  it("teklif yokken iki taraf da serbest; teklif sonrası sıra rakipte, teklif eden bekler", () => {
    assert.equal(turnTeamId(view([])), null);
    assert.equal(canAct(view([]), 1), true);
    assert.equal(canAct(view([]), 2), true);
    const afterHome = view([{ teamId: 1, timeMin: 180 }]);
    assert.equal(turnTeamId(afterHome), 2);
    assert.equal(canAct(afterHome, 1), false, "teklif eden hükmen/ertele/yeni teklif yapamaz");
    assert.equal(canAct(afterHome, 2), true);
    const afterCounter = view([{ teamId: 1, timeMin: 180 }, { teamId: 2, timeMin: 240 }]);
    assert.equal(turnTeamId(afterCounter), 1);
  });
  it("rakip gelmedi: kesin saat + bekleme süresi (10 dk) sonra, sonuç/açık talep yokken", () => {
    const base = view([]);
    const agreed: MatchView = { ...base, scheduling: { ...base.scheduling, status: "agreed", timeMin: 180, deadlineAt: "2026-01-01T17:00:00.000Z" } };
    const kick = kickoffAt(agreed.scheduling.deadlineAt, 180).getTime();
    assert.equal(noShowAvailable(agreed, new Date(kick + NOSHOW_WAIT_MS - 1000)), false, "bekleme süresi dolmadı");
    assert.equal(noShowAvailable(agreed, new Date(kick + NOSHOW_WAIT_MS)), true);
    assert.equal(noShowAvailable({ ...agreed, reportExists: true }, new Date(kick + NOSHOW_WAIT_MS)), false);
    assert.equal(noShowAvailable({ ...agreed, noShowClaimOpen: true }, new Date(kick + NOSHOW_WAIT_MS)), false);
    assert.equal(noShowAvailable(base, new Date(kick + NOSHOW_WAIT_MS)), false, "saat kesinleşmemiş");
    const panel = buildCaptainPanel(1, [agreed], 1);
    // Panel şu an gerçek zamana bakar; kesin saat geçmişte olduğu için buton gelir.
    assert.equal(panel.components.length, 1);
  });
  it("konu kapanış mesajı: anlaşılmış/otomatik/süresi dolmuş maçta 'Saat Ata (yetkili)' butonu; hükmende geri al", () => {
    const base = view([]);
    for (const status of ["agreed", "auto", "expired"] as const) {
      const closing = buildThreadClosing({ ...base, scheduling: { ...base.scheduling, status, timeMin: status === "expired" ? null : 120 } });
      assert.equal(closing.components.length, 1, status);
      assert.match(JSON.stringify(closing.components[0]!.toJSON()), /saat:saatata:1/, status);
    }
    const forfeit = buildThreadClosing({ ...base, scheduling: { ...base.scheduling, status: "forfeit", resolvedTeamId: 1 }, match: { ...base.match, status: "forfeit" } });
    assert.match(JSON.stringify(forfeit.components[0]!.toJSON()), /saat:hukmengeri:1/);
    const played = buildThreadClosing({ ...base, scheduling: { ...base.scheduling, status: "agreed", timeMin: 60 }, match: { ...base.match, status: "played" } });
    assert.equal(played.components.length, 0, "oynanmış maçta Saat Ata yok");
  });

  it("teklif mesajı süre sonunu doğru söyler: yalnız teklif veren varsa cevapsız taraf hükmen, iki taraf da verdiyse ilk tekliflerin ortası", () => {
    const first = view([{ teamId: 1, timeMin: 60 }]);
    const firstText = buildProposalMessage(first, first.proposals[0]!, null).embeds[0]!.toJSON().description ?? "";
    assert.match(firstText, /cevapsız kalırsa \*\*T2\*\* hükmen kaybeder/);
    const third = view([{ teamId: 1, timeMin: 60 }, { teamId: 2, timeMin: 180 }, { teamId: 1, timeMin: 120 }]);
    const thirdText = buildProposalMessage(third, third.proposals[2]!, null).embeds[0]!.toJSON().description ?? "";
    assert.match(thirdText, /cevapsız kalırsa ilk tekliflerin ortası \(\*\*22:00\*\*\) yazılır/, "21:00 ile 23:00'ün ortası");
    assert.doesNotMatch(thirdText, /hükmen kaybeder/);
  });

  it("konu açılışı Rakip Gelmedi'nin yerini doğru söyler: konuda buton yok, saat kanalındaki Saat Ayarla panelinde", () => {
    const opening = buildThreadOpening(view([]));
    const text = opening.embeds[0]!.toJSON().description ?? "";
    assert.match(text, new RegExp(`\\*\\*Rakip Gelmedi\\*\\* ise maç saatinden ${NOSHOW_WAIT_MIN} dk sonra saat kanalındaki \\*\\*Saat Ayarla\\*\\* panelinde çıkar`));
    assert.doesNotMatch(text, /'rakip gelmedi' bu konuda/);
    const ids = opening.components.flatMap((r) => r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")));
    assert.ok(!ids.some((id) => id.startsWith("saat:gelmedi")), "konuda Rakip Gelmedi butonu yok");
  });

  it("rakip gelmedi formu: ekran görüntüsü alanı Discord'da isteğe bağlı (eski uygulamalar), en fazla 1 dosya; zorunluluğu bot denetler", () => {
    const comps = buildNoShowModal(view([])).toJSON().components as unknown as Array<{ component: { type: number; custom_id: string; min_values?: number; max_values?: number; required?: boolean } }>;
    const shot = comps.find((c) => c.component.custom_id === SAAT_FIELDS.screenshot)!.component;
    assert.equal(shot.type, ComponentType.FileUpload);
    assert.equal(shot.required, false);
    assert.equal(shot.min_values, 0);
    assert.equal(shot.max_values, 1);
  });

  it("kaptan panelinde sıra rakipteyken buton yok, uyarı var; sıra bendeyken Kabul Et + 3 buton", () => {
    const waiting = buildCaptainPanel(1, [view([{ teamId: 1, timeMin: 180 }])], 1);
    assert.equal(waiting.components.length, 0);
    assert.match(waiting.embeds[0]!.toJSON().fields?.[0]?.value ?? "", /Sıra \*\*T2\*\*'de/);
    const mine = buildCaptainPanel(1, [view([{ teamId: 1, timeMin: 180 }])], 2);
    assert.equal(mine.components.length, 1);
    const labels = mine.components[0]!.toJSON().components.map((c) => (c as { label: string }).label);
    assert.deepEqual(labels, ["Kabul Et (23:00)", "Saat Teklifi Gönder", "Hükmen Ver", "Ertele"]);
  });
});

describe("saat ayarlama deposu", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const teamIds: number[] = [];
  let leagueId: number;
  const NOW = new Date("2026-09-19T23:00:00Z"); // 02:00 TR
  const DEADLINE = new Date("2026-09-20T17:00:00Z"); // 20:00 TR
  const OPTS = { perTeam: PROPOSALS_PER_TEAM, now: NOW, extendWithinMs: EXTEND_WITHIN_MS, extendByMs: EXTEND_BY_MS };

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-saat-test-"));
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
    db.exec("DELETE FROM team_rights_used; DELETE FROM match_proposals; DELETE FROM match_scheduling; DELETE FROM match_reports; DELETE FROM matches; DELETE FROM league_teams; DELETE FROM leagues;");
    const l = createLeague(db, {
      guildId: GUILD, seasonId, name: "Süper Lig", nameKey: "süper lig", teamCount: 4,
      fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds,
    });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), NOW);
    markPosted(db, l.id, 1, NOW);
    leagueId = l.id;
    openScheduling(db, leagueId, 1, DEADLINE);
  });

  const match = (round = 1) => listMatches(db, leagueId, round)[0]!;

  it("hafta açılınca o haftanın oynanmamış maçları 'open' ve süreli", () => {
    const m = match();
    const s = findScheduling(db, m.id)!;
    assert.equal(s.status, "open");
    assert.equal(s.playRound, 1);
    assert.equal(s.deadlineAt, DEADLINE.toISOString());
    assert.equal(findScheduling(db, match(2).id), null, "2. hafta henüz açılmadı");
    assert.equal(listDueScheduling(db, new Date(DEADLINE.getTime() - 1)).length, 0);
    assert.equal(listDueScheduling(db, DEADLINE).length, 2, "4 takım → haftada 2 maç");
  });

  it("teklif → kabul: anlaşılan saat yazılır; kendi teklifini kabul edemez; eski teklif kabul edilemez", () => {
    const m = match();
    const r1 = addProposal(db, m.id, m.homeTeamId, 180, "capA", OPTS);
    assert.equal(r1.extendedTo, null);
    assert.equal(r1.exhausted, false);
    assert.throws(() => acceptProposal(db, m.id, r1.proposal.id, m.homeTeamId, "capA"), (e: unknown) => e instanceof SchedulingError && e.code === "own_proposal");
    const r2 = addProposal(db, m.id, m.awayTeamId, 240, "capB", OPTS);
    assert.throws(() => acceptProposal(db, m.id, r1.proposal.id, m.awayTeamId, "capB"), (e: unknown) => e instanceof SchedulingError && e.code === "not_latest");
    const accepted = acceptProposal(db, m.id, r2.proposal.id, m.homeTeamId, "capA");
    assert.equal(accepted.timeMin, 240);
    const s = findScheduling(db, m.id)!;
    assert.equal(s.status, "agreed");
    assert.equal(s.timeMin, 240);
    assert.throws(() => addProposal(db, m.id, m.homeTeamId, 60, "capA", OPTS), (e: unknown) => e instanceof SchedulingError && e.code === "closed");
    assert.equal(listOpenScheduling(db, leagueId, 1).length, 1);
  });

  it("takım başına 3 teklif; ikisi de bitirince exhausted", () => {
    const m = match();
    for (let i = 0; i < PROPOSALS_PER_TEAM; i++) addProposal(db, m.id, m.homeTeamId, 60 + i * 15, "capA", OPTS);
    assert.throws(() => addProposal(db, m.id, m.homeTeamId, 0, "capA", OPTS), (e: unknown) => e instanceof SchedulingError && e.code === "no_rights");
    let last = addProposal(db, m.id, m.awayTeamId, 300, "capB", OPTS);
    assert.equal(last.exhausted, false);
    last = addProposal(db, m.id, m.awayTeamId, 300, "capB", OPTS);
    last = addProposal(db, m.id, m.awayTeamId, 300, "capB", OPTS);
    assert.equal(last.exhausted, true);
    assert.equal(listProposals(db, m.id).length, 6);
    const d = decideSettlement(listProposals(db, m.id), m.homeTeamId, m.awayTeamId);
    assert.deepEqual(d, { kind: "auto", timeMin: middleTime(60, 300) });
    assert.equal(resolveAuto(db, m.id, 180), true);
    assert.equal(resolveAuto(db, m.id, 180), false, "ikinci kez olmaz");
    assert.equal(findScheduling(db, m.id)!.status, "auto");
  });

  it("ilk teklif son 30 dakikada gelirse süre 30 dk uzar; sonraki teklifler uzatmaz", () => {
    const m = match();
    const late = { ...OPTS, now: new Date(DEADLINE.getTime() - 10 * 60 * 1000) }; // 19:50
    const r1 = addProposal(db, m.id, m.homeTeamId, 180, "capA", late);
    assert.equal(r1.extendedTo?.toISOString(), new Date(DEADLINE.getTime() + EXTEND_BY_MS).toISOString());
    assert.equal(findScheduling(db, m.id)!.deadlineAt, r1.extendedTo!.toISOString());
    const r2 = addProposal(db, m.id, m.awayTeamId, 180, "capB", { ...OPTS, now: new Date(DEADLINE.getTime() + 20 * 60 * 1000) });
    assert.equal(r2.extendedTo, null);
    assert.equal(listDueScheduling(db, DEADLINE).map((s) => s.matchId).includes(m.id), false, "uzatılan maç 20:00'de vadesi gelmez");
    assert.equal(listDueScheduling(db, new Date(DEADLINE.getTime() + EXTEND_BY_MS)).map((s) => s.matchId).includes(m.id), true);
  });

  it("hükmen: kaybeden 0, rakip 3; her hükmen (kaptanın verdiği de cevapsızlık da) kaybedenin hakkından düşer", () => {
    const m = match();
    assert.equal(resolveForfeit(db, m.id, m.homeTeamId, "capA", FORFEIT_SCORE), true);
    const fresh = findMatchById(db, m.id)!;
    assert.equal(fresh.status, "forfeit");
    assert.deepEqual([fresh.homeScore, fresh.awayScore], [0, FORFEIT_SCORE]);
    assert.equal(findScheduling(db, m.id)!.status, "forfeit");
    assert.equal(rightsUsed(db, leagueId, m.homeTeamId, 1, "hukmen"), 1);
    assert.equal(resolveForfeit(db, m.id, m.homeTeamId, "capA", FORFEIT_SCORE), false, "ikinci kez olmaz");

    const m2 = listMatches(db, leagueId, 1)[1]!;
    assert.equal(resolveForfeit(db, m2.id, m2.awayTeamId, null, FORFEIT_SCORE), true, "cevapsızlık hükmeni");
    assert.equal(rightsUsed(db, leagueId, m2.awayTeamId, 1, "hukmen"), 1, "cevapsızlık hükmeni de hak düşürür");
    assert.equal(rightsUsed(db, leagueId, m2.homeTeamId, 1, "hukmen"), 0, "kazanandan düşmez");
    assert.equal(resolveForfeit(db, m2.id, 9999, null, FORFEIT_SCORE), false, "maçta olmayan takım");
  });

  it("erteleme: maç sıradaki haftaya kayar, o hafta açılınca yeniden open, tekrar ertelenemez; sonuç süresi doğru haftada", () => {
    const m = match();
    addProposal(db, m.id, m.homeTeamId, 180, "capA", OPTS);
    assert.equal(resolvePostpone(db, m.id, m.awayTeamId, "capB"), true);
    assert.equal(findScheduling(db, m.id)!.status, "postponed");
    assert.equal(rightsUsed(db, leagueId, m.awayTeamId, 1, "ertele"), 1);
    assert.equal(findMatchById(db, m.id)!.playRound, 2);
    assert.equal(findMatchById(db, m.id)!.round, 1, "fikstür haftası değişmez");
    assert.deepEqual(listMatchesPlayedIn(db, leagueId, 1).map((x) => x.id).includes(m.id), false);
    assert.deepEqual(listMatchesPlayedIn(db, leagueId, 2).map((x) => x.id).includes(m.id), true);

    // 1. hafta kapanışı: ertelenen maç 0-0 yazılmaz.
    assert.equal(applyResultDeadline(db, leagueId, 1), 1, "yalnızca diğer maç 0-0");
    assert.equal(findMatchById(db, m.id)!.status, "scheduled");

    // 2. hafta açılınca yeniden open, eski teklifler silinmiş.
    const opened = openScheduling(db, leagueId, 2, new Date(DEADLINE.getTime() + 24 * 60 * 60 * 1000));
    assert.equal(opened.includes(m.id), true);
    assert.equal(opened.length, 3, "2 haftanın maçı + ertelenen");
    assert.equal(findScheduling(db, m.id)!.status, "open");
    assert.equal(listProposals(db, m.id).length, 0);
    assert.equal(resolvePostpone(db, m.id, m.homeTeamId, "capA"), false, "ertelenen maç tekrar ertelenmez");

    // 2. hafta kapanışı: bildirilmezse 0-0.
    assert.equal(applyResultDeadline(db, leagueId, 2), 3);
    assert.equal(findMatchById(db, m.id)!.status, "played");
  });

  it("erteleme talebi: kabulde de hak TALEBİ AÇAN takımdan düşer; talep yalnızca açık maçta ve bir kez", () => {
    const m = match();
    assert.equal(requestPostpone(db, m.id, m.homeTeamId, "capA", NOW), true);
    assert.equal(requestPostpone(db, m.id, m.awayTeamId, "capB", NOW), false, "bekleyen talep varken ikincisi olmaz");
    assert.equal(findScheduling(db, m.id)!.postponeRequestedBy, m.homeTeamId);
    assert.equal(resolveMutualPostpone(db, m.id, "capB"), true);
    const s = findScheduling(db, m.id)!;
    assert.equal(s.status, "postponed");
    assert.equal(s.resolvedTeamId, m.homeTeamId);
    assert.equal(findMatchById(db, m.id)!.playRound, 2);
    assert.equal(rightsUsed(db, leagueId, m.homeTeamId, 1, "ertele"), 1, "kabul edilse de talebi açanın hakkı düşer");
    assert.equal(rightsUsed(db, leagueId, m.awayTeamId, 1, "ertele"), 0, "kabul eden taraftan düşmez");
    // Yetkili geri alır (asıl hafta hâlâ açık)
    assert.equal(undoPostpone(db, m.id, true), true);
    assert.deepEqual([findMatchById(db, m.id)!.playRound, findScheduling(db, m.id)!.status], [1, "open"]);
    assert.equal(undoPostpone(db, m.id, true), false, "ikinci kez olmaz");
  });

  it("hükmen geri alma: maç oynanmamış, hak iade, sonuç mesajı kaydı silinir", () => {
    const m = match();
    assert.equal(resolveForfeit(db, m.id, m.homeTeamId, "capA", FORFEIT_SCORE), true);
    assert.equal(rightsUsed(db, leagueId, m.homeTeamId, 1, "hukmen"), 1);
    assert.equal(undoForfeit(db, m.id, false), true);
    const fresh = findMatchById(db, m.id)!;
    assert.deepEqual([fresh.status, fresh.homeScore, fresh.awayScore], ["scheduled", null, null]);
    assert.equal(findScheduling(db, m.id)!.status, "expired", "hafta kapalıysa expired");
    assert.equal(rightsUsed(db, leagueId, m.homeTeamId, 1, "hukmen"), 0, "hak iade");
    assert.equal(undoForfeit(db, m.id, false), false);
  });

  it("rakip gelmedi talebi: maç başına tek açık talep; itiraz bir kez; karar bir kez", () => {
    const m = match();
    const c = createClaim(db, { matchId: m.id, leagueId, claimantTeamId: m.homeTeamId, claimedBy: "capA", screenshotPath: "noshow/1/oda.png", note: null });
    assert.equal(findOpenClaimByMatch(db, m.id)?.id, c.id);
    assert.throws(() => createClaim(db, { matchId: m.id, leagueId, claimantTeamId: m.awayTeamId, claimedBy: "capB", screenshotPath: "x", note: null }), NoShowExistsError);
    assert.equal(contestClaim(db, c.id, "capB"), true);
    assert.equal(contestClaim(db, c.id, "capB"), false);
    assert.equal(decideClaim(db, c.id, "staff", "approved"), true);
    assert.equal(decideClaim(db, c.id, "staff", "rejected"), false);
    assert.equal(findOpenClaimByMatch(db, m.id), null);
  });

  it("açık 'rakip gelmedi' talebi 02:00'de 0-0 yazılmaz; reddedilince yalnızca o maç aynı kuralla kapanır, onaylanınca hükmen yazılabilir", () => {
    const m1 = match();
    const m2 = listMatches(db, leagueId, 1)[1]!;
    for (const m of [m1, m2]) {
      const p = addProposal(db, m.id, m.homeTeamId, 180, "capA", OPTS);
      acceptProposal(db, m.id, p.proposal.id, m.awayTeamId, "capB");
    }
    const c1 = createClaim(db, { matchId: m1.id, leagueId, claimantTeamId: m1.homeTeamId, claimedBy: "capA", screenshotPath: "noshow/oda1.png", note: null });
    const c2 = createClaim(db, { matchId: m2.id, leagueId, claimantTeamId: m2.homeTeamId, claimedBy: "capA", screenshotPath: "noshow/oda2.png", note: null });
    // 02:00: talepli maçlar yetkili kararını bekler.
    assert.equal(applyResultDeadline(db, leagueId, 1), 0);
    assert.equal(findMatchById(db, m1.id)!.status, "scheduled");
    assert.equal(findScheduling(db, m1.id)!.status, "agreed");
    // Reddedilen talep: süre sonu kuralı sonradan yalnızca o maça uygulanır.
    assert.equal(decideClaim(db, c1.id, "staff", "rejected"), true);
    assert.equal(applyResultDeadline(db, leagueId, 1, m2.id), 0, "yalnızca verilen maç: talepsiz kalan m1'e dokunmaz, m2'nin talebi açık");
    assert.equal(findMatchById(db, m1.id)!.status, "scheduled");
    assert.equal(applyResultDeadline(db, leagueId, 1, m1.id), 1);
    const closed = findMatchById(db, m1.id)!;
    assert.deepEqual([closed.status, closed.homeScore, closed.awayScore, closed.unreported], ["played", 0, 0, true]);
    assert.equal(findMatchById(db, m2.id)!.status, "scheduled", "diğer talep hâlâ açık");
    // Onaylanan talep (hafta kapanmış olsa da): handleNoShowDecision'daki adımlarla hükmen yazılır.
    db.prepare("UPDATE match_scheduling SET status = 'open' WHERE match_id = ? AND status IN ('agreed', 'auto')").run(m2.id);
    assert.equal(resolveForfeit(db, m2.id, m2.awayTeamId, null, FORFEIT_SCORE), true);
    assert.equal(decideClaim(db, c2.id, "staff", "approved"), true);
    assert.equal(findMatchById(db, m2.id)!.status, "forfeit");
  });

  it("telafi günü: sıradaki haftaya ertelenen maçlar bu haftaya döner, paylaşım bir gün ötelenir; 'şimdi at' tetikler", () => {
    const m = match();
    assert.equal(resolvePostpone(db, m.id, m.homeTeamId, "capA"), true);
    assert.equal(findMatchById(db, m.id)!.playRound, 2);
    const before = findLeagueById(db, leagueId)!.nextPostAt!;
    assert.deepEqual(addMakeupDay(db, leagueId, 1), [m.id]);
    assert.equal(findMatchById(db, m.id)!.playRound, 1);
    const after = findLeagueById(db, leagueId)!.nextPostAt!;
    assert.equal(new Date(after).getTime() - new Date(before).getTime(), 24 * 60 * 60 * 1000);
    assert.deepEqual(addMakeupDay(db, leagueId, 1), [], "ertelenmiş maç kalmadı");
    assert.equal(postNow(db, leagueId), true);
    assert.ok(new Date(findLeagueById(db, leagueId)!.nextPostAt!).getTime() <= Date.now());
  });

  it("telafi günüyle kendi haftasına geri alınan maç tekrar ertelenemez: Ertele çıkmaz, talep/erteleme reddedilir, ikinci hak düşmez", () => {
    const m = match();
    assert.equal(resolvePostpone(db, m.id, m.homeTeamId, "capA"), true);
    assert.deepEqual(addMakeupDay(db, leagueId, 1), [m.id]);
    openSchedulingFor(db, [m.id], leagueId, 1, DEADLINE);
    assert.deepEqual([findMatchById(db, m.id)!.playRound, findScheduling(db, m.id)!.status], [1, "open"], "telafi: kendi haftasında yeniden açık");

    const v = loadMatchView({ db } as unknown as AppContext, m.id)!;
    assert.equal(v.isPostponed, true, "ertelenmiş sayılır");
    assert.equal(v.canPostpone, false, "Ertele butonu yok");

    assert.equal(requestPostpone(db, m.id, m.awayTeamId, "capB", NOW), false, "erteleme talebi açılamaz");
    assert.equal(resolvePostpone(db, m.id, m.awayTeamId, "capB"), false, "tek taraflı erteleme olmaz");
    db.prepare("UPDATE match_scheduling SET postpone_requested_by = ?, postpone_requested_at = ? WHERE match_id = ?").run(m.awayTeamId, NOW.toISOString(), m.id);
    assert.equal(resolveMutualPostpone(db, m.id, "capA"), false, "karşılıklı erteleme de olmaz");
    assert.equal(findMatchById(db, m.id)!.playRound, 1);
    assert.equal(rightsUsed(db, leagueId, m.awayTeamId, 1, "ertele"), 0, "ikinci erteleme hakkı düşmez");
    assert.equal(rightsUsed(db, leagueId, m.homeTeamId, 1, "ertele"), 1, "ilk erteleme kaydı durur");

    // Erteleme yetkiliyle geri alınmışsa (kayıt silinir) maç yeniden ertelenebilir.
    const other = listMatches(db, leagueId, 1)[1]!;
    assert.equal(resolvePostpone(db, other.id, other.homeTeamId, "capC"), true);
    assert.equal(undoPostpone(db, other.id, true), true);
    assert.equal(loadMatchView({ db } as unknown as AppContext, other.id)!.canPostpone, true);
    assert.equal(resolvePostpone(db, other.id, other.awayTeamId, "capD"), true);
  });

  it("yetkili saat atar: açık/anlaşılmış/otomatik/süresi dolmuş maçta 'agreed' + staffSet; bekleyen erteleme talebi düşer; hükmen/ertelenmişte olmaz", () => {
    const m = match();
    assert.equal(requestPostpone(db, m.id, m.homeTeamId, "capA", NOW), true);
    assert.equal(setStaffTime(db, m.id, 180, "staff"), true, "açık maç + bekleyen talep");
    let s = findScheduling(db, m.id)!;
    assert.equal(s.status, "agreed");
    assert.equal(s.staffSet, true);
    assert.equal(s.timeMin, 180);
    assert.equal(s.resolvedTeamId, null);
    assert.equal(s.resolvedBy, "staff");
    assert.equal(s.postponeRequestedBy, null, "erteleme talebi düştü");
    assert.match(statusLine(view(s)), /yetkili tarafından/);
    assert.equal(setStaffTime(db, m.id, 240, "staff2"), true, "anlaşılmış saat yeniden atanabilir");
    assert.equal(findScheduling(db, m.id)!.timeMin, 240);
    // Süresi dolmuş (teklifsiz) maça da atanır.
    const m2 = listMatches(db, leagueId, 1)[1]!;
    assert.equal(resolveExpired(db, m2.id), true);
    assert.equal(setStaffTime(db, m2.id, 0, "staff"), true);
    assert.equal(findScheduling(db, m2.id)!.status, "agreed");
    // Hükmenle biten maça atanmaz.
    db.exec("DELETE FROM match_scheduling; DELETE FROM match_proposals; DELETE FROM team_rights_used");
    openScheduling(db, leagueId, 1, DEADLINE);
    assert.equal(resolveForfeit(db, m.id, m.homeTeamId, "capA", FORFEIT_SCORE), true);
    assert.equal(setStaffTime(db, m.id, 60, "staff"), false, "hükmen: maç scheduled değil");
    assert.equal(resolvePostpone(db, m2.id, m2.homeTeamId, "capB"), true);
    assert.equal(setStaffTime(db, m2.id, 60, "staff"), false, "ertelenmiş");
    // Sıradaki hafta açılınca (ertelenen maç) staff_set sıfırlanır.
    openScheduling(db, leagueId, 2, new Date(DEADLINE.getTime() + 86_400_000));
    s = findScheduling(db, m2.id)!;
    assert.equal(s.status, "open");
    assert.equal(s.staffSet, false);
    function view(sch: typeof s): MatchView {
      return {
        leagueName: "L", match: findMatchById(db, sch.matchId)!, scheduling: sch, proposals: [],
        home: { id: m.homeTeamId, name: "A", roleId: null, captainIds: [] }, away: { id: m.awayTeamId, name: "B", roleId: null, captainIds: [] },
        rights: { home: { proposalsUsed: 0, forfeitUsed: 0, postponeUsed: 0 }, away: { proposalsUsed: 0, forfeitUsed: 0, postponeUsed: 0 } },
        isPostponed: false, canPostpone: true, reportExists: false, noShowClaimOpen: false,
      };
    }
  });

  it("süre doldu, teklif yok → expired; açık olmayan maçta işlem yapılamaz", () => {
    const m = match();
    assert.equal(resolveExpired(db, m.id), true);
    assert.equal(resolveExpired(db, m.id), false);
    assert.throws(() => addProposal(db, m.id, m.homeTeamId, 0, "capA", OPTS), SchedulingError);
    assert.equal(resolvePostpone(db, m.id, m.homeTeamId, "capA"), false);
    assert.equal(resolveForfeit(db, m.id, m.homeTeamId, "capA", FORFEIT_SCORE), false);
  });
});
