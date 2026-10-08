// Migration 36 "oyuncu_sifirlama": oyuncular ve bağlı her şey silinir, öncesinde yedek alınır; ligler (kanallarıyla) bekler.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { openDatabase } from "../src/db/index.ts";
import { addPenalty, joinRushQueue } from "../src/db/elo.ts";
import { createLeague, findLeagueById, getLeagueTeamIds, startLeague } from "../src/db/leagues.ts";
import { insertApproved } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { roleResetPending } from "../src/kayit/autorole.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";

const GUILD = "g";
const count = (db: DatabaseSync, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("oyuncu veritabanı sıfırlama (migration 36)", () => {
  it("oyuncu, takım, maç ve ELO verisini siler; ligi kanallarıyla bekleyen duruma döndürür; önce yedek alır", () => {
    setLevel("error");
    const dir = mkdtempSync(join(tmpdir(), "sifirlama-"));
    try {
      let db = openDatabase(dir);
      const seasonId = getOrCreateSeason(db, GUILD, 1).id;
      const teamIds: number[] = [];
      let u = 0;
      for (let t = 0; t < 4; t++) {
        const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
        for (let i = 0; i < 4; i++, u++) {
          const p = insertApproved(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, position: "fw", addedBy: "x" });
          roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        }
        const app = createApplication(db, { seasonId, guildId: GUILD, name: `T${t}`, nameKey: `t${t}`, logoPath: "l", submittedBy: "u0", roster });
        approveApplication(db, app.id, "s");
        teamIds.push(app.id);
      }
      const league = createLeague(db, { guildId: GUILD, seasonId, name: "Lig", nameKey: "lig", teamCount: 4, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
      startLeague(db, league.id, generateDoubleRoundRobin(getLeagueTeamIds(db, league.id)), new Date());
      joinRushQueue(db, 1, "gk");
      addPenalty(db, { playerId: 2, system: "elo", points: 5, banHours: 1, reason: "r", issuedBy: "s" });
      assert.ok(count(db, "matches") > 0);

      // Migration 36'yı canlıdaki gibi verinin üstünde yeniden çalıştır.
      db.prepare("DELETE FROM schema_migrations WHERE id = 36").run();
      db.exec("DROP TABLE maintenance_tasks"); // ilk açılışta (boş veride) oluşmuştu; canlıda migration yalnızca bir kez çalışır
      db.close();
      db = openDatabase(dir);

      for (const t of ["players", "team_applications", "team_members", "league_teams", "matches", "elo_queue", "elo_penalties", "elo_ratings"]) {
        assert.equal(count(db, t), 0, t);
      }
      const after = findLeagueById(db, league.id)!;
      assert.equal(after.status, "waiting");
      assert.equal(after.fixtureChannelId, "cf");
      assert.equal(after.lastPostedRound, 0);
      assert.equal(count(db, "seasons"), 1);
      assert.equal(roleResetPending(db), true, "rol temizliği açılışta çalışmak üzere bekliyor");
      db.close();

      const backups = readdirSync(dir).filter((f) => f.startsWith("lig.before-36-"));
      assert.equal(backups.length, 1);
      const old = new DatabaseSync(join(dir, backups[0]!));
      assert.equal(count(old, "players"), 16, "yedekte eski oyuncular duruyor");
      old.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("boş (yeni) veritabanında yedek dosyası oluşturmaz", () => {
    const dir = mkdtempSync(join(tmpdir(), "sifirlama-bos-"));
    try {
      const db = openDatabase(dir);
      assert.equal(roleResetPending(db), false, "yeni kurulumda rol temizliği yok");
      db.close();
      assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("lig.before-")), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
