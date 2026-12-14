import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Guild } from "discord.js";
import { openDatabase, type Database } from "../src/db/index.ts";
import type { Release, Transfer } from "../src/db/transfers.ts";
import type { AppContext } from "../src/discord/types.ts";
import {
  renderMoveCardImage,
  renderScheduleStartImage,
  renderTransferWindowImage,
} from "../src/gorsel/duyuru.ts";
import { setLevel } from "../src/logger.ts";
import { clockTR } from "../src/saat/daily.ts";
import {
  officialTransferPayload,
  releasePayload,
  transferPayload,
} from "../src/transfer/images.ts";

function pngSize(buf: Buffer): { w: number; h: number } {
  assert.equal(buf.toString("latin1", 1, 4), "PNG", "PNG imzası");
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
const team = (name: string) => ({ name, logoPath: null });

describe("duyuru görselleri", () => {
  it("saat ayarlama: maç sayısı arttıkça uzar; maç yoksa da çizilir", async () => {
    const base = { leagueName: "1. Lig", seasonNumber: 1, round: 3, deadline: "20:00", rules: ["a", "b"] };
    const none = pngSize(await renderScheduleStartImage({ ...base, matches: [] }));
    const three = pngSize(await renderScheduleStartImage({ ...base, matches: [0, 1, 2].map((i) => ({ home: team(`A${i}`), away: team(`B${i}`), postponedFrom: i === 2 ? 2 : null })) }));
    assert.equal(none.w, 1200);
    assert.ok(three.h > none.h);
  });

  it("transfer dönemi: açık (kurallı) kapalıdan uzun; takım sayısıyla uzar", async () => {
    const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ ...team(`T${i}`), rosterCount: i }));
    const base = { leagueName: "1. Lig", seasonNumber: 1, maxRoster: 7 };
    const closed = pngSize(await renderTransferWindowImage({ ...base, open: false, teams: teams(4), rules: [] }));
    const open = pngSize(await renderTransferWindowImage({ ...base, open: true, teams: teams(4), rules: ["x", "y"] }));
    const big = pngSize(await renderTransferWindowImage({ ...base, open: false, teams: teams(10), rules: [] }));
    assert.ok(open.h > closed.h);
    assert.ok(big.h > closed.h);
  });

  it("transfer / fesih kartı çizilir (resim yoksa baş harf)", async () => {
    const png = await renderMoveCardImage({ leagueName: null, seasonNumber: null, title: "FESİH", direction: "out", player: { name: "Oyuncu", gameId: "#1", position: null, avatarPath: null }, team: team("Takım"), status: { text: "Kendi isteğiyle ayrıldı", tone: "pending" }, lines: ["Kadro 3 kişi"], tag: "FESİH #1" });
    assert.equal(pngSize(png).w, 1200);
  });

  it("saat: Türkiye saatiyle gösterim", () => {
    assert.equal(clockTR(new Date("2026-09-26T17:00:00Z")), "20:00");
  });
});

describe("transfer kanalı mesajları (görsel + butonlar)", () => {
  let dir: string;
  let db: Database;
  let ctx: AppContext;
  const guild = { id: "g", members: { fetch: async () => ({ displayName: "Yetkili Ali" }) } } as unknown as Guild;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-duyuru-"));
    db = openDatabase(dir);
    ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const player = { discordUserId: "u1", gameName: "Oyuncu", gameId: "#1" };
  const lite = { id: 5, name: "Kartal", roleId: "r5" };
  const transfer = (status: Transfer["status"]): Transfer => ({ id: 7, leagueId: null, seasonId: 1, teamId: 5, playerId: 1, kind: "transfer", status, requestedBy: "c1", decidedBy: status === "pending" ? null : "s1", decidedAt: null, messageId: null, createdAt: "x" });

  it("bekleyen transfer: görsel + oyuncu etiketi + iptal/onay/red butonları; sonuçlanınca butonsuz", async () => {
    const p = await transferPayload(ctx, guild, null, transfer("pending"), player, lite);
    assert.equal(p.files?.length, 1);
    assert.equal(p.embeds, undefined);
    assert.match(p.content ?? "", /<@u1>/);
    assert.equal(p.components?.length, 1);
    const done = await transferPayload(ctx, guild, null, transfer("approved"), player, lite, 5);
    assert.equal(done.components?.length, 0);
    assert.doesNotMatch(done.content ?? "", /<@u1>/);
    assert.match(done.content ?? "", /Onaylandı/);
  });

  it("resmi transfer: onayda ayrı görsel + oyuncu etiketi, butonsuz", async () => {
    const p = await officialTransferPayload(ctx, null, transfer("approved"), player, lite, 5);
    assert.ok(p);
    assert.equal(p.files?.length, 1);
    assert.equal(p.components, undefined);
    assert.match(p.content ?? "", /<@u1>/);
    assert.match(p.content ?? "", /RESMİ/);
  });

  it("fesih: görsel + oyuncu etiketi", async () => {
    const r: Release = { id: 3, leagueId: null, seasonId: 1, teamId: 5, playerId: 1, kind: "captain", releasedBy: "c1", reason: null, messageId: null, createdAt: "x" };
    const p = await releasePayload(ctx, guild, null, r, player, lite, 3);
    assert.equal(p.files?.length, 1);
    assert.match(p.content ?? "", /<@u1>/);
  });
});

describe("duyuru kanalı görselleri", () => {
  it("sezon takımları takım sayısıyla uzar; takım değişikliği tek ve iki takımla çizilir", async () => {
    const { renderSeasonTeamsImage, renderTeamChangeImage } = await import("../src/gorsel/duyuru.ts");
    const teams = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `T${i}`, logoPath: null, captains: i === 0 ? [] : ["a", "b"] }));
    const small = pngSize(await renderSeasonTeamsImage({ leagueName: "1. Lig", seasonNumber: 1, teams: teams(3) }));
    const big = pngSize(await renderSeasonTeamsImage({ leagueName: "1. Lig", seasonNumber: 1, teams: teams(10) }));
    assert.ok(big.h > small.h);
    const base = { leagueName: "1. Lig", seasonNumber: 1, title: "X", chip: "1. LİG", to: { name: "Yeni", logoPath: null }, headline: "h", lines: ["l"] };
    assert.equal(pngSize(await renderTeamChangeImage({ ...base, from: null })).w, 1200);
    assert.equal(pngSize(await renderTeamChangeImage({ ...base, from: { name: "Eski", logoPath: "/yok.png" } })).w, 1200);
  });
});

describe("duyuru mesajları (görsel + etiketler)", () => {
  it("sezon takımları: görsel + takım rolleri; takım geçir: görsel + kaptan etiketi", async () => {
    const { seasonTeamsPayload, teamReplacedPayload } = await import("../src/lig/announce.ts");
    const dir = mkdtempSync(join(tmpdir(), "lig-duyuru2-"));
    const db = openDatabase(dir);
    try {
      const ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
      const p = await seasonTeamsPayload(ctx, "g", "1. Lig", 1, [{ id: 99, name: "A", roleId: "r1", captainIds: ["u1"] }, { id: 98, name: "B", roleId: null, captainIds: [] }]);
      assert.equal(p.files?.length, 1);
      assert.match(p.content ?? "", /<@&r1>/);
      assert.match(p.content ?? "", /1\. Sezon Takımları/);
      const app = (id: number, name: string) => ({ id, name, logoPath: "teams/yok.png" }) as never;
      const r = await teamReplacedPayload(ctx, "1. Lig", 1, app(1, "Eski"), app(2, "Yeni"), { name: "Yeni", roleId: "r2", captainIds: ["c1"] });
      assert.equal(r.files?.length, 1);
      assert.match(r.content ?? "", /<@c1>.*<@&r2>/);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

