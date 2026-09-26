import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { countGrants, grant, hasGrant, listGrants, revoke, setGrants } from "../src/db/staff.ts";
import { canManageMainAdmins } from "../src/discord/permissions.ts";
import type { GuildMember } from "discord.js";
import { setLevel } from "../src/logger.ts";
import { MAIN_ADMIN, PERMISSION_KEYS, isPermission, permissionLabel } from "../src/yetkili/permissions.ts";

const GUILD = "1000";

describe("yetki deposu", () => {
  let dir: string;
  let db: Database;

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-staff-test-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM staff_permissions");
  });

  it("verir, tekrar vermeyi yok sayar, alır", () => {
    assert.equal(grant(db, GUILD, "u1", "oyuncu-duzenle", "owner"), true);
    assert.equal(grant(db, GUILD, "u1", "oyuncu-duzenle", "owner"), false, "ikinci verme sessizce yok sayılır");
    assert.equal(hasGrant(db, GUILD, "u1", "oyuncu-duzenle"), true);
    assert.equal(hasGrant(db, "9999", "u1", "oyuncu-duzenle"), false, "başka sunucuda görünmez");
    assert.equal(revoke(db, GUILD, "u1", "oyuncu-duzenle"), true);
    assert.equal(revoke(db, GUILD, "u1", "oyuncu-duzenle"), false);
    assert.equal(hasGrant(db, GUILD, "u1", "oyuncu-duzenle"), false);
  });

  it("setGrants: seçilen küme tam olarak uygulanır, farkı döner", () => {
    grant(db, GUILD, "u1", "oyuncu-duzenle", "owner");
    const r1 = setGrants(db, GUILD, "u1", PERMISSION_KEYS, ["takim-duzenle"], "owner");
    assert.deepEqual(r1, { added: ["takim-duzenle"], removed: ["oyuncu-duzenle"] });
    assert.equal(hasGrant(db, GUILD, "u1", "takim-duzenle"), true);
    assert.equal(hasGrant(db, GUILD, "u1", "oyuncu-duzenle"), false);

    const r2 = setGrants(db, GUILD, "u1", PERMISSION_KEYS, ["takim-duzenle"], "owner");
    assert.deepEqual(r2, { added: [], removed: [] }, "aynı küme → değişiklik yok");

    const r3 = setGrants(db, GUILD, "u1", PERMISSION_KEYS, [], "owner");
    assert.deepEqual(r3, { added: [], removed: ["takim-duzenle"] }, "boş küme → hepsi alınır");
    assert.equal(listGrants(db, GUILD).length, 0);
  });

  it("ana yönetici ataması: ilkini Yönetici izinli biri yapar, sonrasında yalnızca sahip/ana yönetici", () => {
    // Discord üyesinin yalnızca kullanılan alanları: kimlik, sunucu (sahip) ve izin kontrolü.
    const member = (id: string, admin: boolean) =>
      ({ id, guild: { id: GUILD, ownerId: "owner" }, permissions: { has: () => admin } }) as unknown as GuildMember;

    assert.equal(countGrants(db, GUILD, MAIN_ADMIN), 0);
    assert.equal(canManageMainAdmins(member("owner", false), db), true, "sunucu sahibi her zaman");
    assert.equal(canManageMainAdmins(member("u1", true), db), true, "ana yönetici yokken Yönetici ilkini atar");
    assert.equal(canManageMainAdmins(member("u2", false), db), false, "Yönetici izni olmayan atayamaz");

    grant(db, GUILD, "u1", MAIN_ADMIN, "u1");
    assert.equal(countGrants(db, GUILD, MAIN_ADMIN), 1);
    assert.equal(canManageMainAdmins(member("u1", true), db), true, "ana yönetici yönetmeye devam eder");
    assert.equal(canManageMainAdmins(member("u3", true), db), false, "ilk atamadan sonra Yönetici kapısı kapanır");
  });

  it("setGrants ana-yonetici satırına ve listede olmayan anahtarlara dokunmaz", () => {
    grant(db, GUILD, "u1", MAIN_ADMIN, "owner");
    const r = setGrants(db, GUILD, "u1", PERMISSION_KEYS, ["oyuncu-duzenle", "bilinmeyen-yetki"], "owner");
    assert.deepEqual(r, { added: ["oyuncu-duzenle"], removed: [] });
    assert.equal(hasGrant(db, GUILD, "u1", MAIN_ADMIN), true, "ana yöneticilik korunur");
    assert.equal(hasGrant(db, GUILD, "u1", "bilinmeyen-yetki"), false, "katalog dışı anahtar yazılmaz");
    setGrants(db, GUILD, "u1", PERMISSION_KEYS, [], "owner");
    assert.equal(hasGrant(db, GUILD, "u1", MAIN_ADMIN), true, "boş küme de ana yöneticiliği almaz");
  });

  it("listGrants kullanıcı ve yetkiye göre sıralı döner", () => {
    grant(db, GUILD, "u2", "takim-duzenle", "owner");
    grant(db, GUILD, "u1", "takim-duzenle", "owner");
    grant(db, GUILD, "u1", "oyuncu-duzenle", "owner");
    assert.deepEqual(
      listGrants(db, GUILD).map((g) => [g.discordUserId, g.permission]),
      [["u1", "oyuncu-duzenle"], ["u1", "takim-duzenle"], ["u2", "takim-duzenle"]],
    );
  });
});

describe("yetki kataloğu", () => {
  it("bilinen anahtarları tanır, ana yöneticiyi ayrı etiketler", () => {
    assert.equal(isPermission("oyuncu-duzenle"), true);
    assert.equal(isPermission("ana-yonetici"), false, "ana yönetici panelden verilen bir yetki değildir");
    assert.equal(isPermission("toString"), false, "prototip anahtarları yetki sayılmaz");
    assert.match(permissionLabel("takim-duzenle"), /Takım kadrosu/);
    assert.match(permissionLabel(MAIN_ADMIN), /Ana yönetici/);
    assert.equal(permissionLabel("x"), "x");
  });
});
