import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import {
  LeagueNameTakenError,
  TeamAlreadyInLeagueError,
  createLeague,
  findLeagueById,
  getLeagueTeamIds,
  listLeagues,
  listLeaguesDueForPost,
  markPosted,
  startLeague,
  teamsInLeagues,
  updateLeague,
} from "../src/db/leagues.ts";
import { listMatches, maxRound } from "../src/db/matches.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { setLevel } from "../src/logger.ts";
import { teamNameKey } from "../src/takim/validation.ts";

const GUILD = "1000";

describe("ligler", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const teamIds: number[] = [];

  function league(name: string, ids: number[], extra: Partial<Parameters<typeof createLeague>[1]> = {}) {
    return createLeague(db, {
      guildId: GUILD,
      seasonId,
      name,
      nameKey: teamNameKey(name),
      teamCount: ids.length,
      fixtureChannelId: "cf",
      standingsChannelId: "cs",
      createdBy: "owner",
      teamIds: ids,
      ...extra,
    });
  }

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-leagues-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    // 4 takım × 4 oyuncu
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
    db.exec("DELETE FROM league_teams; DELETE FROM leagues;");
  });

  it("lig oluşturur, bekler, takımları sıralı döner", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    assert.equal(l.status, "waiting");
    assert.equal(l.teamCount, 2);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[0], teamIds[1]]);
    assert.equal(listLeagues(db, seasonId).length, 1);
    assert.deepEqual([...teamsInLeagues(db, seasonId).entries()], [[teamIds[0], l.id], [teamIds[1], l.id]]);
  });

  it("aynı adı (büyük/küçük harf) ve aynı takımı iki ligde engeller; hata iz bırakmaz", () => {
    league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    assert.throws(() => league("SÜPER LİG", [teamIds[2]!, teamIds[3]!]), LeagueNameTakenError);
    assert.throws(
      () => league("1. Lig", [teamIds[2]!, teamIds[1]!]),
      (err: unknown) => err instanceof TeamAlreadyInLeagueError && err.teamId === teamIds[1],
    );
    assert.equal(listLeagues(db, seasonId).length, 1, "rollback");
  });

  it("düzenleme: bekleyen ligde takımlar değişir, kendi takımları çakışma sayılmaz, başlamış lig düzenlenmez", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!]);
    const input = { name: "Süper Lig", nameKey: "süper lig", teamCount: 3, fixtureChannelId: "cf2", standingsChannelId: "cs", teamIds: [teamIds[1]!, teamIds[2]!, teamIds[3]!] };
    assert.equal(updateLeague(db, l.id, input), true);
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[1], teamIds[2], teamIds[3]]);
    assert.equal(findLeagueById(db, l.id)?.fixtureChannelId, "cf2");
    assert.equal(teamsInLeagues(db, seasonId).has(teamIds[0]!), false, "çıkarılan takım serbest");

    league("1. Lig", [teamIds[0]!]);
    assert.throws(
      () => updateLeague(db, l.id, { ...input, teamIds: [teamIds[1]!, teamIds[0]!] }),
      (err: unknown) => err instanceof TeamAlreadyInLeagueError && err.teamId === teamIds[0],
    );
    assert.deepEqual(getLeagueTeamIds(db, l.id), [teamIds[1], teamIds[2], teamIds[3]], "rollback: eski takımlar yerinde");

    db.prepare("UPDATE leagues SET status = 'active' WHERE id = ?").run(l.id);
    assert.equal(updateLeague(db, l.id, input), false);
  });

  it("başlatma: waiting → active, fikstür yazılır, ikinci tıklama false; haftalık paylaşım takibi", () => {
    const l = league("Süper Lig", [teamIds[0]!, teamIds[1]!, teamIds[2]!, teamIds[3]!]);
    const fixture = generateDoubleRoundRobin(getLeagueTeamIds(db, l.id));
    const at = new Date("2026-09-20T23:00:00Z");
    assert.equal(startLeague(db, l.id, fixture, at), true);
    assert.equal(startLeague(db, l.id, fixture, at), false, "çift tıklama");
    const fresh = findLeagueById(db, l.id)!;
    assert.equal(fresh.status, "active");
    assert.equal(fresh.nextPostAt, at.toISOString());
    assert.equal(listMatches(db, l.id).length, 12);
    assert.equal(listMatches(db, l.id, 1).length, 2);
    assert.equal(maxRound(db, l.id), 6);

    assert.deepEqual(listLeaguesDueForPost(db, new Date("2026-09-20T22:59:00Z")).map((x) => x.id), []);
    assert.deepEqual(listLeaguesDueForPost(db, at).map((x) => x.id), [l.id]);
    markPosted(db, l.id, 1, new Date("2026-09-21T23:00:00Z"));
    assert.equal(findLeagueById(db, l.id)?.lastPostedRound, 1);
    assert.deepEqual(listLeaguesDueForPost(db, at), []);
    markPosted(db, l.id, 6, null);
    assert.equal(findLeagueById(db, l.id)?.nextPostAt, null);
  });
});
