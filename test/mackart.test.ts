import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import type { NoShowClaim } from "../src/db/noshow.ts";
import type { MatchScheduling, Proposal } from "../src/db/scheduling.ts";
import type { AppContext } from "../src/discord/types.ts";
import { renderMatchCardImage } from "../src/gorsel/mackart.ts";
import { setLevel } from "../src/logger.ts";
import { resultStatLines } from "../src/mac/post.ts";
import {
  noShowPayload,
  postponeAnsweredPayload,
  postponeRequestPayload,
  proposalPayload,
  resolvedProposalPayload,
  statusCard,
  supersededProposalPayload,
  threadClosingPayload,
  threadOpeningPayload,
} from "../src/saat/images.ts";
import type { MatchView } from "../src/saat/view.ts";

const height = (png: Buffer) => png.readUInt32BE(20);
const base = { title: "MAÇ SONUCU", chip: "1. Lig · 3. Hafta", leagueName: "1. Lig", seasonNumber: 1, home: { name: "Kartal Spor", logoPath: null }, away: { name: "Aslanlar FC", logoPath: "/yok.png" } };

describe("maç kartı görseli", () => {
  it("skor + istatistik tablosu; satır sayısıyla uzar; not şeridi ve madde listesi çizilir", async () => {
    const row = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Oyuncu ${i}`, goals: i, assists: 1, cs: 0 }));
    const short = await renderMatchCardImage({ ...base, center: { kicker: "MAÇ SONU", big: "1 - 0", tone: "hot" }, stats: { home: row(1), away: [] } });
    const long = await renderMatchCardImage({ ...base, center: { kicker: "MAÇ SONU", big: "5 - 4", tone: "hot" }, stats: { home: row(6), away: row(4) } });
    assert.ok(height(long) > height(short));
    await renderMatchCardImage({ ...base, center: { kicker: "SONUÇ", big: "3 - 0", tone: "off" }, highlight: "home", note: "Hükmen" });
    await renderMatchCardImage({ ...base, title: "SAAT TEKLİFİ", center: { kicker: "TEKLİF", big: "22:30", tone: "pending" }, caption: "x", lines: { title: "Ne yapılır", items: ["a", "b"] } });
  });

  it("sonuç satırları: istatistiksiz oyuncu yazılmaz, eksik gol KK olarak eklenir", () => {
    const s = (name: string, goals: number, assists = 0, cs = 0) => ({ teamId: 1, playerId: 1, goals, assists, cleanSheets: cs, gameName: name, gameId: "#1" });
    const lines = resultStatLines(3, [s("Paz", 2), s("Boş", 0), s("Kaleci", 0, 0, 1)]);
    assert.deepEqual(lines.map((l) => l.name), ["Paz", "Kaleci", "KK (kendi kalesine)"]);
    assert.equal(lines.at(-1)!.goals, 1);
    assert.equal(resultStatLines(0, []).length, 0);
  });
});

describe("saat ayarlama mesajları (görsel + butonlar + etiketler)", () => {
  let dir: string;
  let db: Database;
  let ctx: AppContext;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-mackart-"));
    db = openDatabase(dir);
    ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const sched = (over: Partial<MatchScheduling> = {}): MatchScheduling => ({
    matchId: 5, leagueId: 1, playRound: 3, status: "open", deadlineAt: "2026-09-27T17:00:00Z", timeMin: null, resolvedTeamId: null, resolvedBy: null, resolvedAt: null,
    messageChannelId: null, messageId: null, threadId: null, resultMessageId: null, postponeRequestedBy: null, postponeRequestedAt: null, postponeRequestedUser: null, staffSet: false, ...over,
  });
  const proposal: Proposal = { id: 9, matchId: 5, teamId: 10, timeMin: 150, proposedBy: "u1", createdAt: "x" };
  const view = (s: Partial<MatchScheduling> = {}, proposals: Proposal[] = []): MatchView => ({
    leagueName: "1. Lig",
    match: { id: 5, leagueId: 1, round: 3, half: 1, homeTeamId: 10, awayTeamId: 20, homeScore: null, awayScore: null, status: "scheduled", playRound: 3, unreported: false },
    scheduling: sched(s),
    proposals,
    home: { id: 10, name: "Kartal Spor", roleId: null, captainIds: ["c1"] },
    away: { id: 20, name: "Aslanlar FC", roleId: null, captainIds: ["c3", "c4"] },
    rights: { home: { proposalsUsed: 1, forfeitUsed: 0, postponeUsed: 0 }, away: { proposalsUsed: 0, forfeitUsed: 0, postponeUsed: 0 } },
    isPostponed: false,
    canPostpone: true,
    reportExists: false,
    noShowClaimOpen: false,
  });

  it("teklif: görsel, rakip kaptanlar etiketli, embed yok, butonlar aynen", async () => {
    const p = await proposalPayload(ctx, view({}, [proposal]), proposal, null);
    assert.equal(p.files.length, 1);
    assert.deepEqual(p.embeds, []);
    assert.match(p.content, /<@c3> <@c4>/);
    assert.doesNotMatch(p.content, /<@c1>/);
    assert.equal(p.components.length, 1);
  });

  it("eski / karara bağlanan teklif ve cevaplanan erteleme: butonsuz görsel, eski ek kalkar", async () => {
    for (const p of [
      await supersededProposalPayload(ctx, view({}, [proposal]), proposal),
      await resolvedProposalPayload(ctx, view({ status: "agreed", timeMin: 150 }, [proposal])),
      await postponeAnsweredPayload(ctx, view({ status: "postponed", resolvedTeamId: 10 }), 10, false),
    ]) {
      assert.equal(p.files.length, 1);
      assert.deepEqual(p.components, []);
      assert.deepEqual(p.attachments, []);
    }
  });

  it("açılış, kapanış, erteleme talebi, rakip gelmedi: görsel + etiketler + butonlar", async () => {
    const open = await threadOpeningPayload(ctx, view());
    assert.equal(open.files.length, 1);
    assert.match(open.content, /<@c1> <@c3> <@c4>/);
    assert.equal(open.components.length, 2);
    const closing = await threadClosingPayload(ctx, view({ status: "forfeit", resolvedTeamId: 20 }));
    assert.equal(closing.files.length, 1);
    assert.equal(closing.components.length, 1, "Hükmeni Geri Al");
    const req = await postponeRequestPayload(ctx, view(), 10, new Date("2026-09-27T18:00:00Z"));
    assert.match(req.content, /<@c3> <@c4>/);
    assert.equal(req.components.length, 1);
    const claim: NoShowClaim = { id: 1, matchId: 5, leagueId: 1, claimantTeamId: 10, claimedBy: "c1", screenshotPath: "x.png", note: "gelmediler", status: "open", opponentResponse: null, opponentUser: null, messageId: null, decidedBy: null, decidedAt: null, createdAt: "x" };
    const ns = await noShowPayload(ctx, view({ status: "agreed", timeMin: 150 }), claim);
    assert.equal(ns.files.length, 1);
    assert.equal(ns.components.length, 1);
  });

  it("durum paneli: hükmen skoru kaybedene göre, ertelemede ERTELENDİ, teklifsiz son saat", () => {
    assert.equal(statusCard(view({ status: "forfeit", resolvedTeamId: 10 })).center.big, "0 - 3");
    assert.equal(statusCard(view({ status: "forfeit", resolvedTeamId: 20 })).center.big, "3 - 0");
    assert.equal(statusCard(view({ status: "postponed", resolvedTeamId: 10 })).center.big, "ERTELENDİ");
    assert.equal(statusCard(view({ status: "agreed", timeMin: 150, staffSet: true })).center.small, "yetkili belirledi");
    assert.equal(statusCard(view()).center.big, "20:00");
  });
});

