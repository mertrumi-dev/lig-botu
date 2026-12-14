import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { approve, findApprovedByUsers, insertPending } from "../src/db/players.ts";
import { getCurrentSeason, getOrCreateSeason, setApplicationsOpen } from "../src/db/seasons.ts";
import {
  PlayerAlreadyInTeamError,
  TeamNameTakenError,
  approveApplication,
  createApplication,
  findActiveByPlayer,
  findApplicationById,
  getRoster,
  listApplications,
  rejectApplication,
  replaceRoster,
  updateApplication,
  updateTeamIdentity,
} from "../src/db/teams.ts";
import { setLevel } from "../src/logger.ts";
import { teamNameKey } from "../src/takim/validation.ts";

const GUILD = "1000";

describe("sezonlar", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-seasons-test-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("sezon oluşturur, mevcut sezon en yüksek numaradır, eskiye dönülmez", () => {
    assert.equal(getCurrentSeason(db, GUILD), null);
    const s15 = getOrCreateSeason(db, GUILD, 15);
    assert.equal(s15.applicationsOpen, false);
    assert.equal(getOrCreateSeason(db, GUILD, 15).id, s15.id, "aynı numara aynı sezon");
    setApplicationsOpen(db, s15.id, true);
    assert.equal(getCurrentSeason(db, GUILD)?.applicationsOpen, true);
    const s16 = getOrCreateSeason(db, GUILD, 16);
    assert.equal(getCurrentSeason(db, GUILD)?.id, s16.id);
    assert.throws(() => getOrCreateSeason(db, GUILD, 14), /eski/);
    assert.equal(getOrCreateSeason(db, GUILD, 15).id, s15.id, "var olan eski sezon yine bulunur");
  });
});

describe("takım başvuruları", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const playerIds: Record<string, number> = {};

  function approvedPlayer(userId: string): number {
    const p = insertPending(db, {
      guildId: GUILD,
      discordUserId: userId,
      gameName: `P${userId}`,
      gameId: `#id${userId}`,
      avatarPath: "x.png",
    });
    approve(db, p.id, "staff");
    return p.id;
  }

  function app(name: string, ids: number[], extra: Partial<Parameters<typeof createApplication>[1]> = {}) {
    return createApplication(db, {
      seasonId,
      guildId: GUILD,
      name,
      nameKey: teamNameKey(name),
      logoPath: "logo.png",
      submittedBy: "u1",
      roster: ids.map((playerId, i) => ({ playerId, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" })),
      ...extra,
    });
  }

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-teams-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    for (const u of ["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"]) playerIds[u] = approvedPlayer(u);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM team_members; DELETE FROM team_applications;");
  });

  it("findApprovedByUsers yalnızca onaylıları döner", () => {
    const pending = insertPending(db, { guildId: GUILD, discordUserId: "u9", gameName: "P9", gameId: "#id9", avatarPath: "x" });
    const map = findApprovedByUsers(db, GUILD, ["u1", "u9", "yok"]);
    assert.deepEqual([...map.keys()], ["u1"]);
    db.prepare("DELETE FROM players WHERE id = ?").run(pending.id);
  });

  it("başvuru oluşturur ve kadroyu sıralı döner", () => {
    const a = app("Kartal FC", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.equal(a.status, "pending");
    const roster = getRoster(db, a.id);
    assert.deepEqual(
      roster.map((m) => [m.role, m.discordUserId]),
      [["c1", "u1"], ["c2", "u2"], ["player", "u3"], ["player", "u4"]],
    );
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u3!)?.role, "player");
  });

  it("ad/logo değişikliği: bekleyen ve onaylı takımda; ad çakışırsa hata; reddedilmişte olmaz; kadro değişmez", () => {
    const a = app("Kartal FC", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    const b = app("Aslan FC", [playerIds.u5!, playerIds.u6!, playerIds.u7!, playerIds.u8!]);
    approveApplication(db, a.id, "staff");
    assert.equal(updateTeamIdentity(db, a.id, { name: "Kartal SK", nameKey: teamNameKey("Kartal SK") }), true, "onaylı: yalnızca ad");
    let fresh = findApplicationById(db, a.id)!;
    assert.equal(fresh.name, "Kartal SK");
    assert.equal(fresh.logoPath, "logo.png", "logo verilmedi → aynı kalır");
    assert.equal(fresh.status, "approved");
    assert.equal(getRoster(db, a.id).length, 4);
    assert.equal(updateTeamIdentity(db, b.id, { name: "Aslan FC", nameKey: teamNameKey("Aslan FC"), logoPath: "teams/yeni.png" }), true, "bekleyen: yalnızca logo");
    assert.equal(findApplicationById(db, b.id)!.logoPath, "teams/yeni.png");
    assert.throws(() => updateTeamIdentity(db, b.id, { name: "KARTAL sk", nameKey: teamNameKey("KARTAL sk") }), TeamNameTakenError, "ad sezonda tekil");
    rejectApplication(db, b.id, "staff", "sebep");
    assert.equal(updateTeamIdentity(db, b.id, { name: "Yeni", nameKey: "yeni" }), false, "reddedilmiş takım düzenlenmez");
    fresh = findApplicationById(db, a.id)!;
    assert.equal(fresh.name, "Kartal SK");
  });

  it("aynı takım adını (büyük/küçük harf farkıyla) engeller", () => {
    app("Kartal FC", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.throws(() => app("KARTAL fc", [playerIds.u5!, playerIds.u6!, playerIds.u7!, playerIds.u8!]), TeamNameTakenError);
  });

  it("bir oyuncu iki takımda olamaz ve çakışan oyuncu bildirilir", () => {
    app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.throws(
      () => app("B", [playerIds.u5!, playerIds.u6!, playerIds.u7!, playerIds.u3!]),
      (err: unknown) => err instanceof PlayerAlreadyInTeamError && err.playerId === playerIds.u3,
    );
    assert.equal(listApplications(db, seasonId).length, 1, "başarısız başvuru iz bırakmaz (rollback)");
  });

  it("düzenleme kadroyu değiştirir, kendi kadrosuyla çakışmaz", () => {
    const a = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    const ok = updateApplication(db, a.id, {
      name: "A Yeni",
      nameKey: teamNameKey("A Yeni"),
      roster: [
        { playerId: playerIds.u2!, role: "c1" },
        { playerId: playerIds.u1!, role: "c2" },
        { playerId: playerIds.u5!, role: "player" },
        { playerId: playerIds.u6!, role: "player" },
      ],
    });
    assert.equal(ok, true);
    assert.equal(findApplicationById(db, a.id)?.name, "A Yeni");
    assert.equal(findApplicationById(db, a.id)?.logoPath, "logo.png", "logo verilmeyince değişmez");
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u3!), null, "çıkarılan oyuncu serbest");
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u5!)?.application.id, a.id);
  });

  it("düzenlemede başka takımdaki oyuncu alınamaz ve eski kadro korunur", () => {
    const a = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    app("B", [playerIds.u5!, playerIds.u6!, playerIds.u7!, playerIds.u8!]);
    assert.throws(
      () =>
        updateApplication(db, a.id, {
          name: "A",
          nameKey: "a",
          roster: [
            { playerId: playerIds.u1!, role: "c1" },
            { playerId: playerIds.u2!, role: "c2" },
            { playerId: playerIds.u3!, role: "player" },
            { playerId: playerIds.u8!, role: "player" },
          ],
        }),
      (err: unknown) => err instanceof PlayerAlreadyInTeamError && err.playerId === playerIds.u8,
      "çakışan oyuncu doğru bildirilir (kendi kadrosu çakışma sayılmaz)",
    );
    assert.equal(getRoster(db, a.id).length, 4, "rollback: eski kadro yerinde");
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u4!)?.application.id, a.id);
  });

  it("onay tek kez işlenir; onaylı başvuru düzenlenemez", () => {
    const a = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.equal(approveApplication(db, a.id, "s1"), true);
    assert.equal(approveApplication(db, a.id, "s2"), false);
    assert.equal(rejectApplication(db, a.id, "s2", "x"), false);
    assert.equal(updateApplication(db, a.id, { name: "A", nameKey: "a", roster: [] }), false);
    assert.equal(findApplicationById(db, a.id)?.decidedBy, "s1");
    assert.equal(getRoster(db, a.id).length, 4, "onaylı kadro kalır");
  });

  it("replaceRoster: bekleyen ve onaylı takımda kadroyu değiştirir, durumu korur, reddedilende çalışmaz", () => {
    const a = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    const newRoster = [
      { playerId: playerIds.u2!, role: "c1" as const },
      { playerId: playerIds.u1!, role: "c2" as const },
      { playerId: playerIds.u3!, role: "player" as const },
      { playerId: playerIds.u5!, role: "player" as const },
    ];
    assert.equal(replaceRoster(db, a.id, newRoster), true);
    assert.deepEqual(
      getRoster(db, a.id).map((m) => [m.role, m.discordUserId]),
      [["c1", "u2"], ["c2", "u1"], ["player", "u3"], ["player", "u5"]],
    );
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u4!), null, "çıkarılan oyuncu serbest");

    approveApplication(db, a.id, "s1");
    assert.equal(replaceRoster(db, a.id, [...newRoster.slice(0, 3), { playerId: playerIds.u6!, role: "player" }]), true);
    assert.equal(findApplicationById(db, a.id)?.status, "approved", "durum değişmez");
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u6!)?.application.id, a.id);

    app("B", [playerIds.u7!, playerIds.u8!, playerIds.u4!, playerIds.u5!]);
    assert.throws(
      () => replaceRoster(db, a.id, [...newRoster.slice(0, 3), { playerId: playerIds.u7!, role: "player" }]),
      (err: unknown) => err instanceof PlayerAlreadyInTeamError && err.playerId === playerIds.u7,
    );
    assert.equal(getRoster(db, a.id).length, 4, "rollback: kadro yerinde");
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u6!)?.application.id, a.id);

    const b = listApplications(db, seasonId).find((x) => x.name === "B")!;
    rejectApplication(db, b.id, "s1", "x");
    assert.equal(replaceRoster(db, b.id, [{ playerId: playerIds.u7!, role: "c1" }]), false, "reddedilen takım düzenlenmez");
    assert.equal(getRoster(db, b.id).length, 0);
  });

  it("red: oyuncular serbest kalır, kadro snapshot'ta saklanır, ad tekrar kullanılabilir", () => {
    const a = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.equal(rejectApplication(db, a.id, "s1", "eksik"), true);
    assert.equal(getRoster(db, a.id).length, 0);
    assert.equal(findActiveByPlayer(db, seasonId, playerIds.u1!), null);
    const snapshot = db.prepare("SELECT roster_snapshot FROM team_applications WHERE id = ?").get(a.id) as { roster_snapshot: string };
    assert.equal(JSON.parse(snapshot.roster_snapshot).length, 4);
    const again = app("A", [playerIds.u1!, playerIds.u2!, playerIds.u3!, playerIds.u4!]);
    assert.notEqual(again.id, a.id);
  });
});

