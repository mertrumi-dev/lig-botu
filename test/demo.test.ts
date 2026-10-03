import assert from "node:assert/strict";
import { DiscordAPIError } from "discord.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { DEMO_TEAMS, renderFakeScreenshot, renderTeamCrest } from "../src/demo/art.ts";
import { applyMentionPolicy } from "../src/demo/engine.ts";
import { deleteDemoMessages, demoRecordFrom, installDemoRecorder, keptPanelIds } from "../src/demo/messages.ts";
import { addDemoMessage, addDemoPlayer, createDemo, deleteDemoRecords, demoActive, demoMessages, isDemoUser, setDemoStatus } from "../src/demo/state.ts";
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

describe("Demo mesajları: kayıt ve silme", () => {
  let dir: string;
  let db: Database;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), "lig-demo-msg-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("REST cevabından kanal mesajı ve konu ayıklanır; başka istekler kaydedilmez", () => {
    assert.deepEqual(demoRecordFrom("/channels/10/messages", { id: "100", channel_id: "10" }), { channelId: "10", messageId: "100", isThread: false });
    assert.deepEqual(demoRecordFrom("/channels/10/threads", { id: "200", parent_id: "10" }), { channelId: "10", messageId: "200", isThread: true });
    assert.deepEqual(demoRecordFrom("/channels/10/messages/100/threads", { id: "100", parent_id: "10" }), { channelId: "10", messageId: "100", isThread: true });
    assert.equal(demoRecordFrom("/channels/10/messages/100/reactions", { id: "1" }), null);
    assert.equal(demoRecordFrom("/interactions/1/tok/callback", null), null);
    assert.equal(demoRecordFrom("/guilds/1/emojis", { id: "5" }), null);
  });

  it("yalnızca demo sürerken ve bu sunucunun kanallarında kaydeder (DM hariç)", async () => {
    const responses: Record<string, unknown> = {
      "/channels/10/messages": { id: "101", channel_id: "10" },
      "/channels/99/messages": { id: "102", channel_id: "99" },
      "/channels/10/threads": { id: "103", parent_id: "10" },
    };
    const rest = { post: async (route: string) => responses[route] };
    const cache = new Map<string, unknown>([["10", { guildId: "g2" }], ["99", { recipientId: "u" }]]);
    const ctx = { db, config: { discordGuildId: "g2" }, client: { rest, channels: { cache } } } as unknown as AppContext;
    installDemoRecorder(ctx);
    await rest.post("/channels/10/messages");
    assert.equal(demoMessages(db, "g2").length, 0); // demo yok
    createDemo(db, "g2", "rol", "u");
    assert.deepEqual(await rest.post("/channels/10/messages"), { id: "101", channel_id: "10" }); // cevap aynen döner
    await rest.post("/channels/99/messages");
    await rest.post("/channels/10/threads");
    assert.deepEqual(demoMessages(db, "g2"), [
      { channelId: "10", messageId: "101", isThread: false },
      { channelId: "10", messageId: "103", isThread: true },
    ]);
    setDemoStatus(db, "g2", "finished");
    responses["/channels/10/messages"] = { id: "104", channel_id: "10" };
    await rest.post("/channels/10/messages");
    assert.equal(demoMessages(db, "g2").length, 2); // demo bitti
  });

  it("Temizle: konular silinir, içlerindeki mesajlar ayrıca denenmez; sabit paneller kalır; zaten silinmiş başarılı sayılır", async () => {
    const g = "g3";
    db.prepare("INSERT INTO guild_settings (guild_id, elo_queue_message_id, rules_message_ids) VALUES (?, 'p1', '[\"r1\",\"r2\"]')").run(g);
    assert.deepEqual([...keptPanelIds(db, g)].sort(), ["p1", "r1", "r2"]);
    for (const [ch, id, thread] of [["20", "1", false], ["20", "2", false], ["20", "p1", false], ["20", "r1", false], ["20", "3", true], ["3", "4", false], ["21", "5", false], ["22", "6", false]] as const) {
      addDemoMessage(db, g, ch, id, thread);
    }
    const deletedIds: string[] = [];
    const gone = () => new DiscordAPIError({ code: 10008, message: "Unknown Message" }, 10008, 404, "DELETE", "/x", {});
    const text = (id: string, opts: { bulkFails?: boolean; goneIds?: string[] } = {}) => ({
      id,
      isThread: () => false,
      isTextBased: () => true,
      isDMBased: () => false,
      bulkDelete: async (ids: string[]) => {
        if (opts.bulkFails) throw new Error("Missing Permissions");
        deletedIds.push(...ids);
        return new Map(ids.map((i) => [i, i]));
      },
      messages: {
        delete: async (mid: string) => {
          if (opts.goneIds?.includes(mid)) throw gone();
          deletedIds.push(mid);
        },
      },
    });
    const channels: Record<string, unknown> = {
      "3": { isThread: () => true, delete: async () => void deletedIds.push("thread3") },
      "20": text("20"),
      "21": text("21", { bulkFails: true, goneIds: ["5"] }),
    };
    const ctx = {
      db,
      client: {
        channels: {
          fetch: async (id: string) => {
            if (channels[id]) return channels[id];
            throw new DiscordAPIError({ code: 10003, message: "Unknown Channel" }, 10003, 404, "GET", "/x", {});
          },
        },
      },
    } as unknown as AppContext;
    const r = await deleteDemoMessages(ctx, { id: g } as never);
    assert.deepEqual(deletedIds.sort(), ["1", "2", "thread3"]);
    assert.deepEqual(r, { deleted: 5, failed: 0 }); // konu + 2 toplu + kanal 21'de zaten yok + kanal 22 yok
  });
});
