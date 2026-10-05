import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, findLeagueById, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { openScheduling, resolveForfeit, resolvePostpone, rightsUsed } from "../src/db/scheduling.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import type { AppContext } from "../src/discord/types.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { renderWeekDividerGif } from "../src/gorsel/hafta.ts";
import { renderRightsImage } from "../src/lig/image.ts";
import { currentHalf, rightsRows } from "../src/lig/live.ts";
import { FORFEIT_SCORE } from "../src/lig/validation.ts";
import { setLevel } from "../src/logger.ts";

const GUILD = "1000";

describe("canlı takım hakları", () => {
  let dir: string;
  let db: Database;
  let ctx: AppContext;
  let leagueId: number;
  const teamIds: number[] = [];

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-live-test-"));
    db = openDatabase(dir);
    ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
    const seasonId = getOrCreateSeason(db, GUILD, 1).id;
    let u = 0;
    for (const name of ["Zeytin", "Aslan", "Çınar", "Boğa"]) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      for (let i = 0; i < 2; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, avatarPath: "x", position: "fw" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : "c2" });
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name, nameKey: name.toLowerCase(), logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
    }
    const l = createLeague(db, { guildId: GUILD, seasonId, name: "Lig", nameKey: "lig", teamCount: 4, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), new Date());
    leagueId = l.id;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const names = () => new Map(teamIds.map((id, i) => [id, ["Zeytin", "Aslan", "Çınar", "Boğa"][i]!]));

  it("kalan hükmen / erteleme: kullanılan düşer (görsel hak kaydını aynen yansıtır); ad sırası; 0'ın altına inmez; devre son paylaşılan haftadan", () => {
    assert.equal(currentHalf(ctx, findLeagueById(db, leagueId)!), 1, "paylaşım yokken 1. devre");
    const [m1, m2] = listMatches(db, leagueId, 1);
    markPosted(db, leagueId, 1, new Date());
    openScheduling(db, leagueId, 1, new Date(Date.now() + 3600_000));
    assert.ok(resolveForfeit(db, m1!.id, m1!.homeTeamId, "c1", FORFEIT_SCORE), "Hükmen Ver");
    assert.ok(resolveForfeit(db, m2!.id, m2!.homeTeamId, null, FORFEIT_SCORE), "cevapsızlık hükmeni");
    const m3 = listMatches(db, leagueId, 2)[0]!;
    markPosted(db, leagueId, 2, new Date());
    openScheduling(db, leagueId, 2, new Date(Date.now() + 3600_000));
    assert.ok(resolvePostpone(db, m3.id, m3.awayTeamId, "c2"));

    const league = findLeagueById(db, leagueId)!;
    const n = names();
    const forfeit = rightsRows(ctx, league, currentHalf(ctx, league), "hukmen", n);
    const postpone = rightsRows(ctx, league, currentHalf(ctx, league), "ertele", n);
    assert.deepEqual(forfeit.map((r) => n.get(r.teamId)), ["Aslan", "Boğa", "Çınar", "Zeytin"]);
    const left = (rows: typeof forfeit, id: number) => rows.find((r) => r.teamId === id)!.left;
    assert.equal(left(forfeit, m1!.homeTeamId), 2);
    // Cevapsızlık hükmeninin hak düşürüp düşürmediği kural meselesi (db/scheduling.ts resolveForfeit); görsel hak kaydını aynen gösterir.
    const m2Used = rightsUsed(db, leagueId, m2!.homeTeamId, 1, "hukmen");
    assert.equal(left(forfeit, m2!.homeTeamId), 3 - m2Used);
    assert.equal(left(postpone, m3.awayTeamId), 2);
    assert.equal([...forfeit, ...postpone].reduce((a, r) => a + r.left, 0), 4 * 6 - 2 - m2Used);

    // Bir devrede 3'ten fazla hükmen düşebilir (her hükmen haktan düşer); kalan hak 0'da durur.
    const extra = db.prepare("INSERT INTO team_rights_used (league_id, team_id, match_id, half, kind, used_by) VALUES (?, ?, ?, 1, 'hukmen', 'system')");
    for (let i = 0; i < 4; i++) extra.run(leagueId, m1!.homeTeamId, m1!.id);
    assert.equal(left(rightsRows(ctx, league, 1, "hukmen", n), m1!.homeTeamId), 0, "eksiye düşmez");

    const second = listMatches(db, leagueId).find((m) => m.half === 2)!;
    markPosted(db, leagueId, second.round, new Date());
    const now = findLeagueById(db, leagueId)!;
    assert.equal(currentHalf(ctx, now), 2);
    assert.ok([...rightsRows(ctx, now, 2, "hukmen", n), ...rightsRows(ctx, now, 2, "ertele", n)].every((r) => r.left === 3), "2. devrede haklar yenilenir");
  });

  it("görsel: satır sayısıyla uzar, 0 hak da çizilir", async () => {
    const teams = new Map(teamIds.map((id) => [id, { id, name: `T${id}`, logoPath: null }]));
    const h = (png: Buffer) => png.readUInt32BE(20);
    const one = await renderRightsImage({ kind: "hukmen", leagueName: "Lig", seasonNumber: 1, half: 1, perHalf: 3, teams, rows: [{ teamId: teamIds[0]!, left: 0 }] });
    const four = await renderRightsImage({ kind: "ertele", leagueName: "Lig", seasonNumber: 1, half: 2, perHalf: 3, teams, rows: teamIds.map((teamId) => ({ teamId, left: 1 })) });
    assert.ok(h(four) > h(one));
  });
});

describe("hafta ayracı GIF", () => {
  it("döngüsel GIF, 1200×320; aynı hafta bellekten gelir", async () => {
    const gif = await renderWeekDividerGif({ round: 12, leagueName: "Çok Uzun Bir Lig Adı", seasonNumber: 3 });
    assert.equal(gif.subarray(0, 6).toString("latin1"), "GIF89a");
    assert.equal(gif.readUInt16LE(6), 1200);
    assert.equal(gif.readUInt16LE(8), 320);
    assert.ok(gif.includes(Buffer.from("NETSCAPE2.0", "latin1")), "sonsuz döngü");
    assert.ok(gif.length < 3 * 1024 * 1024, `boyut ${gif.length}`);
    assert.equal(await renderWeekDividerGif({ round: 12, leagueName: "Çok Uzun Bir Lig Adı", seasonNumber: 3 }), gif);
  });
});
