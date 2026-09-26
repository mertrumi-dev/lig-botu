import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { DEMO_TEAMS, renderFakeScreenshot, renderTeamCrest } from "../src/demo/art.ts";
import { applyMentionPolicy } from "../src/demo/engine.ts";
import { addDemoPlayer, createDemo, deleteDemoRecords, demoActive, isDemoUser, setDemoStatus } from "../src/demo/state.ts";
import type { AppContext } from "../src/discord/types.ts";
import { renderChampionImage, renderSeasonAwardsImage } from "../src/gorsel/sezon.ts";
import { LOGO_MAX_BYTES } from "../src/takim/validation.ts";

const height = (png: Buffer) => png.readUInt32BE(20);

describe("Demo görselleri", () => {
  it("8 farklı arma; her biri logo sınırının (256 KB) altında", () => {
    assert.equal(new Set(DEMO_TEAMS.map((t) => t.name)).size, 8);
    for (const t of DEMO_TEAMS) assert.ok(renderTeamCrest(t).length < LOGO_MAX_BYTES, t.name);
    assert.ok(renderFakeScreenshot({ home: "A", away: "B", homeScore: 2, awayScore: 1, label: "1. YARI" }).length > 0);
  });

  it("şampiyon görseli kadroyla uzar; ödüller boş verilerle de çizilir", async () => {
    const base = { leagueName: "Lig", seasonNumber: 1, team: { name: "A", logoPath: null }, record: { played: 14, won: 9, drawn: 3, lost: 2, gf: 30, ga: 12, points: 30 }, margin: 2 };
    const p = (i: number) => ({ name: `O${i}`, avatarPath: null, position: "fw" as const, role: "player" as const, goals: i, assists: 0, cleanSheets: 0 });
    const short = await renderChampionImage({ ...base, roster: [p(1), p(2)] });
    const long = await renderChampionImage({ ...base, roster: [1, 2, 3, 4, 5, 6].map(p) });
    assert.ok(height(long) > height(short));
    await renderSeasonAwardsImage({ leagueName: "Lig", seasonNumber: 1, podium: [], kings: { goals: null, assists: null, cleanSheets: null }, seasonTeam: {}, mvp: null });
  });
});

describe("Demo durumu: etiket bastırma ve DM atlama", () => {
  let dir: string;
  let db: Database;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "lig-demo-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("demo sürerken etiket kapalı; bitince / temizlenince eski ayar geri gelir", () => {
    const client = { options: {} as { allowedMentions?: unknown } };
    const ctx = { db, client } as unknown as AppContext;
    applyMentionPolicy(ctx, "g");
    assert.equal(client.options.allowedMentions, undefined);
    createDemo(db, "g", "rol", "u");
    assert.ok(demoActive(db, "g"));
    applyMentionPolicy(ctx, "g");
    assert.deepEqual(client.options.allowedMentions, { parse: [], repliedUser: false });
    setDemoStatus(db, "g", "finished");
    applyMentionPolicy(ctx, "g");
    assert.equal(client.options.allowedMentions, undefined);
  });

  it("demo oyuncusu tanınır; kayıt silinince tanınmaz", () => {
    db.prepare("INSERT INTO players (guild_id, discord_user_id, game_name, game_id, avatar_path, status) VALUES ('g', 'u1', 'A', '#aaa', 'x', 'approved')").run();
    addDemoPlayer(db, "g", 1, "u1", true);
    assert.ok(isDemoUser(db, "u1"));
    assert.ok(!isDemoUser(db, "u2"));
    deleteDemoRecords(db, "g");
    assert.ok(!isDemoUser(db, "u1"));
  });
});
