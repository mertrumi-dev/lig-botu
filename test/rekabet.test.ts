import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Guild } from "discord.js";
import { openDatabase, type Database } from "../src/db/index.ts";
import type { EloMatch, MatchPlayer } from "../src/db/elo.ts";
import type { AppContext } from "../src/discord/types.ts";
import {
  dateTimeTR,
  lobbyPayload,
  matchCardPayload,
  penaltyPayload,
  profilePayload,
  rankedPanelPayload,
  resultPayload,
  rushQueuePayload,
  scrimPanelPayload,
} from "../src/elo/images.ts";
import type { PlayerLite } from "../src/elo/view.ts";
import {
  renderArenaResultImage,
  renderLeaderboardImage,
  renderLobbyImage,
  renderRushQueueImage,
} from "../src/gorsel/rekabet.ts";
import { setLevel } from "../src/logger.ts";

const height = (png: Buffer) => png.readUInt32BE(20);
const lite = (id: number, rating: number, position: "gk" | "fw" | null = null): PlayerLite => ({ playerId: id, discordUserId: `u${id}`, gameName: `Oyuncu${id}`, rating, position });

describe("ELO / Ranked görselleri", () => {
  it("liderlik: boş tablo da çizilir; satır sayısıyla uzar", async () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `O${i}`, rating: 1200 - i * 10, wins: 5, losses: 2 }));
    const short = await renderLeaderboardImage({ title: "ELO LİDERLİK", chip: "RUSH", footerLeft: "ELO", boards: [{ title: "Rush", rows: [] }], note: "" });
    const long = await renderLeaderboardImage({ title: "ELO LİDERLİK", chip: "RUSH", footerLeft: "ELO", boards: [{ title: "Rush", rows: rows(15) }], note: "" });
    assert.ok(height(long) > height(short));
  });

  it("kuyruk: dolu/boş yer; lobi: takım boyutuna göre uzar; sonuç çizilir", async () => {
    await renderRushQueueImage({ players: [], size: 8, goalkeepers: 2, rules: ["a"] });
    const one = await renderLobbyImage({ lobbyId: 1, modeLabel: "Ranked 1v1", size: 1, members: [], status: { text: "x", tone: "pending" }, lines: [] });
    const four = await renderLobbyImage({ lobbyId: 1, modeLabel: "Hazırlık", size: 4, members: [], status: { text: "x", tone: "pending" }, lines: [] });
    assert.ok(height(four) > height(one));
    await renderArenaResultImage({ title: "MAÇ SONUCU", chip: "1V1", footerLeft: "Ranked", redScore: 2, blueScore: 1, winner: "red", red: [{ name: "A", before: 1000, after: 1024 }], blue: [{ name: "B", before: 1000, after: 976 }], note: "" });
    await renderArenaResultImage({ title: "MAÇ SONUCU", chip: "HAZIRLIK", footerLeft: "Hazırlık Maçı", unrated: true, redScore: 2, blueScore: 1, winner: "red", red: [{ name: "A", before: 1000, after: 1000 }], blue: [{ name: "B", before: 1000, after: 1000 }], note: "puansız" });
  });

  it("tarih: Türkiye saatiyle gün.ay saat", () => {
    assert.equal(dateTimeTR("2026-09-27T17:30:00Z"), "27.09 20:30");
  });
});

describe("ELO / Ranked mesajları (görsel + butonlar + etiketler)", () => {
  let dir: string;
  let db: Database;
  let ctx: AppContext;
  const guild = { id: "g", members: { fetch: async () => ({ displayName: "Yetkili Ali" }) } } as unknown as Guild;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-rekabet-"));
    db = openDatabase(dir);
    ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const match = (over: Partial<EloMatch> = {}): EloMatch => ({
    id: 12, mode: "rush", status: "open", hostPlayerId: 1, threadId: null, cardMessageId: null, redScore: null, blueScore: null, reportedBy: null, reportedAt: null,
    screenshotPath: null, reportMessageId: null, winner: null, decidedBy: null, finalizedAt: null, resultMessageId: null, redPartyId: null, bluePartyId: null, roomPassword: "482", createdAt: "x", ...over,
  });
  const red = [lite(1, 1100, "gk"), lite(2, 1000, "fw")];
  const blue = [lite(3, 990, "gk"), lite(4, 1050, "fw")];

  it("kuyruk ve Ranked paneli: görsel + butonlar, düzenlemede eski ek kalkar", async () => {
    const q = await rushQueuePayload(red);
    assert.equal(q.files?.length, 1);
    assert.deepEqual(q.embeds, []);
    assert.deepEqual(q.attachments, []);
    assert.equal(q.components?.length, 1);
    const r = await rankedPanelPayload();
    assert.equal(r.files?.length, 1);
    assert.equal(r.components?.length, 1);
    const h = await scrimPanelPayload();
    assert.equal(h.files?.length, 1, "Hazırlık Maçı paneli görsel");
    assert.equal(h.components?.length, 1);
  });

  it("maç kartı: oyuncular etiketli, görsel, Sonuç Bildir / İptal butonları", async () => {
    const p = await matchCardPayload({ match: match(), red, blue, host: red[0]! });
    assert.equal(p.files?.length, 1);
    assert.equal(p.embeds, undefined);
    for (const u of ["<@u1>", "<@u2>", "<@u3>", "<@u4>"]) assert.ok(p.content?.includes(u));
    assert.equal(p.components?.length, 1);
  });

  it("kesin sonuç: görsel + skor satırı, oyuncuları etiketlemez", async () => {
    const m = match({ status: "final", redScore: 3, blueScore: 1, winner: "red" });
    const players: MatchPlayer[] = [...red, ...blue].map((p, i) => ({ matchId: 12, playerId: p.playerId, team: i < 2 ? "red" : "blue", position: p.position ?? null, ratingBefore: p.rating, ratingAfter: p.rating + (i < 2 ? 16 : -16), vote: null }));
    const p = await resultPayload(ctx, guild, { match: m, red, blue, host: null }, players, "s1", false);
    assert.equal(p.files?.length, 1);
    assert.match(p.content ?? "", /3 – 1/);
    assert.doesNotMatch(p.content ?? "", /<@u\d>/);
  });

  it("lobi: görsel + üyeler etiketli + butonlar", async () => {
    const p = await lobbyPayload({
      party: { id: 4, mode: "r2v2", leaderPlayerId: 1, size: 2, status: "open", messageId: null, searchingSince: null, createdAt: "x" },
      members: [{ partyId: 4, accepted: true, ...lite(1, 1000) }, { partyId: 4, accepted: false, ...lite(2, 1000) }],
    });
    assert.equal(p.files?.length, 1);
    assert.match(p.content ?? "", /<@u1> <@u2>/);
    assert.equal(p.components?.length, 1);
  });

  it("ceza: görsel + oyuncu etiketi; /elo kartı görsel", async () => {
    const p = await penaltyPayload(ctx, guild, "elo", "rush", lite(9, 950), -50, "2026-09-27T17:30:00Z", "Odaya gelmedi", "s1");
    assert.equal(p.files?.length, 1);
    assert.match(p.content ?? "", /<@u9>/);
    const card = await profilePayload(ctx, { system: "elo", player: lite(9, 950), ratings: [{ playerId: 9, mode: "rush", rating: 950, matches: 3, wins: 1, losses: 2, streak: -1, best: 1010, rank: 4 }], recent: [], banUntil: null, today: 0 });
    assert.equal(card.files?.length, 1);
  });
});

