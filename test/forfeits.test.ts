import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, insertPending, setCaptainBan } from "../src/db/players.ts";
import { applyResultDeadline } from "../src/db/reports.ts";
import { openScheduling, resolveForfeit } from "../src/db/scheduling.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { accumulation, claimForfeitAlert, forfeitLosses } from "../src/lig/forfeits.ts";
import { FORFEIT_SCORE } from "../src/lig/validation.ts";
import { setLevel } from "../src/logger.ts";
import { resolveRoster } from "../src/takim/roster.ts";

const GUILD = "1000";

describe("hükmen birikimi ve kaptanlık yasağı", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  let leagueId: number;
  const teamIds: number[] = [];
  const users: string[] = [];

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-forfeits-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    let u = 0;
    for (let t = 0; t < 4; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      for (let i = 0; i < 4; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, avatarPath: "x", position: "fw" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        users.push(`u${u}`);
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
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

  it("devrede 3 hükmen/bildirmeme → bir kez 'half' kartı; sezonda 4 → 'season' kartı; tekrar etmez", () => {
    const loser = teamIds[0]!;
    // 1. devre: takım 0'ın 3 maçı (3 hafta) — ilk ikisi hükmen, üçüncüsü bildirilmedi.
    const mine = listMatches(db, leagueId).filter((m) => m.half === 1 && (m.homeTeamId === loser || m.awayTeamId === loser));
    assert.equal(mine.length, 3);
    for (const [i, m] of mine.entries()) {
      markPosted(db, leagueId, m.round, new Date());
      openScheduling(db, leagueId, m.round, new Date(Date.now() + 3600_000));
      if (i < 2) {
        assert.equal(resolveForfeit(db, m.id, loser, null, FORFEIT_SCORE), true);
        assert.equal(claimForfeitAlert(db, leagueId, loser, 1), null, `henüz eşik yok (${i + 1})`);
      } else {
        assert.ok(applyResultDeadline(db, leagueId, m.round) >= 1);
      }
    }
    assert.equal(forfeitLosses(db, leagueId, loser, 1), 2);
    assert.deepEqual(accumulation(db, leagueId, loser, 1), { halfForfeits: 2, halfUnreported: 1, seasonForfeits: 2, seasonUnreported: 1 });
    assert.equal(claimForfeitAlert(db, leagueId, loser, 1), "half");
    assert.equal(claimForfeitAlert(db, leagueId, loser, 1), null, "aynı kart ikinci kez atılmaz");

    // 2. devre ilk maçı hükmen → sezonda 4 → season kartı (bir kez)
    const second = listMatches(db, leagueId).find((m) => m.half === 2 && (m.homeTeamId === loser || m.awayTeamId === loser))!;
    markPosted(db, leagueId, second.round, new Date());
    openScheduling(db, leagueId, second.round, new Date(Date.now() + 3600_000));
    assert.equal(resolveForfeit(db, second.id, loser, "cap", FORFEIT_SCORE), true);
    assert.equal(claimForfeitAlert(db, leagueId, loser, 2), "season");
    assert.equal(claimForfeitAlert(db, leagueId, loser, 2), null);
    // Rakip takımın (kazanan) hükmen kaybı yok
    const opp = second.homeTeamId === loser ? second.awayTeamId : second.homeTeamId;
    assert.equal(forfeitLosses(db, leagueId, opp, null), 0);
  });

  it("kaptanlık yasağı: yasaklı oyuncu C1/C2 olamaz, oyuncu olabilir; yasak süresi geçince serbest", () => {
    const players = db.prepare("SELECT id, discord_user_id FROM players ORDER BY id").all() as Array<{ id: number; discord_user_id: string }>;
    const banned = players[0]!;
    setCaptainBan(db, banned.id, 16);
    const season16 = getOrCreateSeason(db, GUILD, 16).id;
    const shape = { c1: banned.discord_user_id, c2: players[1]!.discord_user_id, players: [players[2]!.discord_user_id, players[3]!.discord_user_id], all: players.slice(0, 4).map((p) => p.discord_user_id) };
    const asCaptain = resolveRoster(db, GUILD, season16, shape, null);
    assert.equal(asCaptain.ok, false);
    assert.match((asCaptain as { errors: string[] }).errors[0]!, /kaptan olamaz/);
    const asPlayer = resolveRoster(db, GUILD, season16, { ...shape, c1: players[2]!.discord_user_id, players: [banned.discord_user_id, players[3]!.discord_user_id] }, null);
    assert.equal(asPlayer.ok, true);
    const season17 = getOrCreateSeason(db, GUILD, 17).id;
    assert.equal(resolveRoster(db, GUILD, season17, shape, null).ok, true, "17. sezonda yasak bitti");
  });

  it("kadroda kaydı onay bekleyen oyuncu 'kayıtlı değil' yerine 'onay bekliyor' diye yazılır", () => {
    insertPending(db, { guildId: GUILD, discordUserId: "upending", gameName: "Bekleyen", gameId: "#bekleyen", avatarPath: "x", position: "fw" });
    const season18 = getOrCreateSeason(db, GUILD, 18).id;
    const shape = { c1: "u4", c2: "u5", players: ["upending", "uyok"], all: ["u4", "u5", "upending", "uyok"] };
    const r = resolveRoster(db, GUILD, season18, shape, null);
    assert.equal(r.ok, false);
    const errors = (r as { errors: string[] }).errors;
    assert.deepEqual(errors, ["Veritabanında yok (önce takım başvurusu / transfer ya da Manuel Kayıt ile eklenmeli): <@uyok>", "Kaydı henüz yetkili onayı bekliyor: <@upending>"]);
  });
});
