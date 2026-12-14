import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import {
  DuplicateRegistrationError,
  approve,
  deletePending,
  findActiveByGameId,
  findActiveByUser,
  findById,
  insertPending,
  reject,
  updateIdentity,
} from "../src/db/players.ts";
import { getGuildSettings, setGuildSetting } from "../src/db/settings.ts";
import { setLevel } from "../src/logger.ts";

const GUILD = "1000";

function reg(discordUserId: string, gameId: string) {
  return { guildId: GUILD, discordUserId, gameName: "Oyuncu", gameId, avatarPath: `uploads/players/${discordUserId}.png` };
}

describe("players deposu", () => {
  let dir: string;
  let db: Database;

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-players-test-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM players");
  });

  it("bekleyen kayıt ekler ve bulur", () => {
    const p = insertPending(db, reg("u1", "#c48f57"));
    assert.equal(p.status, "pending");
    assert.equal(findActiveByUser(db, GUILD, "u1")?.id, p.id);
    assert.equal(findActiveByGameId(db, GUILD, "#c48f57")?.id, p.id);
    assert.equal(findActiveByUser(db, "9999", "u1"), null, "başka sunucuda görünmez");
  });

  it("aynı Discord hesabıyla ikinci aktif kaydı engeller", () => {
    insertPending(db, reg("u1", "#aaa111"));
    assert.throws(
      () => insertPending(db, reg("u1", "#bbb222")),
      (err: unknown) => err instanceof DuplicateRegistrationError && err.field === "discordUser",
    );
  });

  it("aynı oyun ID'siyle başka hesaptan kaydı engeller", () => {
    insertPending(db, reg("u1", "#aaa111"));
    assert.throws(
      () => insertPending(db, reg("u2", "#aaa111")),
      (err: unknown) => err instanceof DuplicateRegistrationError && err.field === "gameId",
    );
  });

  it("onaylı kayıt varken de ikinci kaydı engeller", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    assert.equal(approve(db, p.id, "staff1"), true);
    assert.throws(() => insertPending(db, reg("u1", "#ccc333")), DuplicateRegistrationError);
    assert.throws(() => insertPending(db, reg("u3", "#aaa111")), DuplicateRegistrationError);
  });

  it("reddedilen kayıt yeniden başvuruyu engellemez", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    assert.equal(reject(db, p.id, "staff1", "ID yanlış"), true);
    assert.equal(findActiveByUser(db, GUILD, "u1"), null);
    const p2 = insertPending(db, reg("u1", "#aaa111"));
    assert.notEqual(p2.id, p.id);
    assert.equal(findById(db, p.id)?.rejectReason, "ID yanlış");
  });

  it("onay yalnızca bir kez işlenir (iki yetkili aynı anda)", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    assert.equal(approve(db, p.id, "staff1"), true);
    assert.equal(approve(db, p.id, "staff2"), false);
    assert.equal(reject(db, p.id, "staff2", "x"), false);
    const fresh = findById(db, p.id)!;
    assert.equal(fresh.status, "approved");
    assert.equal(fresh.decidedBy, "staff1");
  });

  it("red sonrası onay yapılamaz", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    assert.equal(reject(db, p.id, "staff1", "sebep"), true);
    assert.equal(approve(db, p.id, "staff2"), false);
  });

  it("updateIdentity yalnızca onaylı kaydı değiştirir ve ID tekilliğini korur", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    assert.equal(updateIdentity(db, p.id, "Yeni", "#bbb222"), false, "bekleyen kayıt güncellenmez");
    approve(db, p.id, "staff1");
    assert.equal(updateIdentity(db, p.id, "Yeni", "#bbb222"), true);
    const fresh = findById(db, p.id)!;
    assert.equal(fresh.gameName, "Yeni");
    assert.equal(fresh.gameId, "#bbb222");
    assert.equal(findActiveByGameId(db, GUILD, "#aaa111"), null, "eski ID serbest kalır");

    const q = insertPending(db, reg("u2", "#ccc333"));
    approve(db, q.id, "staff1");
    assert.throws(
      () => updateIdentity(db, q.id, "Q", "#bbb222"),
      (err: unknown) => err instanceof DuplicateRegistrationError && err.field === "gameId",
    );
    assert.equal(findById(db, q.id)?.gameId, "#ccc333", "çakışan güncelleme iz bırakmaz");
  });

  it("deletePending yalnızca bekleyen kaydı siler", () => {
    const p = insertPending(db, reg("u1", "#aaa111"));
    approve(db, p.id, "staff1");
    assert.equal(deletePending(db, p.id), false);
    const q = insertPending(db, reg("u2", "#bbb222"));
    assert.equal(deletePending(db, q.id), true);
    assert.equal(findById(db, q.id), null);
  });
});

describe("guild ayarları", () => {
  it("boş ayarları null döner ve upsert eder", () => {
    const dir = mkdtempSync(join(tmpdir(), "lig-settings-test-"));
    const db = openDatabase(dir);
    try {
      assert.deepEqual(getGuildSettings(db, GUILD), {
        guildId: GUILD,
        staffChannelId: null,
        staffRoleId: null,
        registeredRoleId: null,
        logChannelId: null,
        captainRoleId: null,
        idChannelId: null,
        goalEmoji: null,
        assistEmoji: null,
        csEmoji: null,
        rulesChannelId: null,
        rulesMessageId: null,
    rulesMessageIds: null,
        eloQueueChannelId: null, rankedChannelId: null, eloMatchChannelId: null, eloResultsChannelId: null, eloLeaderboardChannelId: null, eloQueueMessageId: null, rankedMessageId: null, eloLeaderboardMessageId: null, rankedMatchChannelId: null, rankedResultsChannelId: null, rankedLeaderboardChannelId: null, rankedLeaderboardMessageId: null, scrimChannelId: null, scrimMessageId: null, scrimChatChannelId: null, scrimRoleId: null, hzPanelMessageId: null,
      });
      setGuildSetting(db, GUILD, "staffChannelId", "c1");
      setGuildSetting(db, GUILD, "registeredRoleId", "r1");
      setGuildSetting(db, GUILD, "staffChannelId", "c2");
      setGuildSetting(db, GUILD, "logChannelId", "c9");
      setGuildSetting(db, GUILD, "captainRoleId", "r5");
      setGuildSetting(db, GUILD, "idChannelId", "c7");
      setGuildSetting(db, GUILD, "rulesChannelId", "c8");
      assert.deepEqual(getGuildSettings(db, GUILD), {
        guildId: GUILD,
        staffChannelId: "c2",
        staffRoleId: null,
        registeredRoleId: "r1",
        logChannelId: "c9",
        captainRoleId: "r5",
        idChannelId: "c7",
        goalEmoji: null,
        assistEmoji: null,
        csEmoji: null,
        rulesChannelId: "c8",
        rulesMessageId: null,
    rulesMessageIds: null,
        eloQueueChannelId: null, rankedChannelId: null, eloMatchChannelId: null, eloResultsChannelId: null, eloLeaderboardChannelId: null, eloQueueMessageId: null, rankedMessageId: null, eloLeaderboardMessageId: null, rankedMatchChannelId: null, rankedResultsChannelId: null, rankedLeaderboardChannelId: null, rankedLeaderboardMessageId: null, scrimChannelId: null, scrimMessageId: null, scrimChatChannelId: null, scrimRoleId: null, hzPanelMessageId: null,
      });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

