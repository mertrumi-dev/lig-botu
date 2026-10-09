// Ayrı "lige kayıt" adımı kalktı (2026-10-07): oyuncu takım başvurusu / transferle "İsim #id mevki" satırıyla veritabanına girer.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { DuplicateRegistrationError, findActiveByUser, insertApproved, insertPending } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { buildIdCardEmbed } from "../src/kayit/idCard.ts";
import { parseQuickIdentity } from "../src/kayit/quick.ts";
import { setLevel } from "../src/logger.ts";
import { playersNeedingIdentity, resolveRoster } from "../src/takim/roster.ts";
import { teamIdChangeRow } from "../src/discord/components/kimlik.ts";

const GUILD = "g";

describe("isim #ID satırı", () => {
  it("isim, ID ve isteğe bağlı mevkiyi ayırır", () => {
    assert.deepEqual(parseQuickIdentity("Mert Can  #C48F57 fw"), { ok: true, value: { gameName: "Mert Can", gameId: "#c48f57", position: "fw" } });
    assert.deepEqual(parseQuickIdentity("Ali #abc123"), { ok: true, value: { gameName: "Ali", gameId: "#abc123", position: null } });
    assert.deepEqual(parseQuickIdentity("Veli #abc123 Kaleci"), { ok: true, value: { gameName: "Veli", gameId: "#abc123", position: "gk" } });
    assert.deepEqual(parseQuickIdentity("Ayşe #abc123 orta saha"), { ok: true, value: { gameName: "Ayşe", gameId: "#abc123", position: "os" } });
  });

  it("# yoksa, ID kısa ya da mevki tanınmazsa anlaşılır hata", () => {
    assert.match((parseQuickIdentity("Mert c48f57") as { error: string }).error, /'#' ile/);
    assert.equal(parseQuickIdentity("Mert #ab").ok, false);
    assert.match((parseQuickIdentity("Mert #c48f57 xx") as { error: string }).error, /Mevki anlaşılmadı/);
    assert.equal(parseQuickIdentity("#c48f57").ok, false, "isim boş");
  });
});

describe("veritabanına doğrudan giriş", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "kayitsiz-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("yeni oyuncu yetkili onayı olmadan onaylı ve ekran görüntüsüz eklenir", () => {
    const p = insertApproved(db, { guildId: GUILD, discordUserId: "u1", gameName: "Mert", gameId: "#c48f57", position: "fw", addedBy: "cap" });
    assert.equal(p.status, "approved");
    assert.equal(p.avatarPath, "");
    assert.equal(p.decidedBy, "cap");
    assert.equal(findActiveByUser(db, GUILD, "u1")?.id, p.id);
  });

  it("aynı oyun ID'si ya da aynı Discord hesabı ikinci kez eklenemez", () => {
    assert.throws(
      () => insertApproved(db, { guildId: GUILD, discordUserId: "u2", gameName: "Kopya", gameId: "#c48f57", position: null, addedBy: "cap" }),
      (e: unknown) => e instanceof DuplicateRegistrationError && e.field === "gameId",
    );
    assert.throws(
      () => insertApproved(db, { guildId: GUILD, discordUserId: "u1", gameName: "Mert", gameId: "#yeni123", position: null, addedBy: "cap" }),
      (e: unknown) => e instanceof DuplicateRegistrationError && e.field === "discordUser",
    );
  });

  it("onay bekleyen eski kayıt, oyuncunun kendi girdiği bilgiyle onaylanır", () => {
    const pending = insertPending(db, { guildId: GUILD, discordUserId: "u3", gameName: "Kendi", gameId: "#kendi1", avatarPath: "players/u3.png", position: "gk" });
    const p = insertApproved(db, { guildId: GUILD, discordUserId: "u3", gameName: "Kendi", gameId: "#kendi1", position: "gk", addedBy: "cap" });
    assert.equal(p.id, pending.id);
    assert.equal(p.status, "approved");
    assert.equal(p.avatarPath, "players/u3.png");
  });

  it("eklenen oyuncular sonraki sezonda aynı kayıtla kadroya girer", () => {
    for (const [u, id] of [["u4", "#dort4"], ["u5", "#bes55"], ["u6", "#alti6"]] as const) {
      insertApproved(db, { guildId: GUILD, discordUserId: u, gameName: u, gameId: id, position: null, addedBy: "cap" });
    }
    const shape = { c1: "u1", c2: "u3", players: ["u4", "u5", "u6"], all: ["u1", "u3", "u4", "u5", "u6"] };
    const s1 = resolveRoster(db, GUILD, getOrCreateSeason(db, GUILD, 1).id, shape, null);
    const s2 = resolveRoster(db, GUILD, getOrCreateSeason(db, GUILD, 2).id, shape, null);
    assert.equal(s1.ok && s2.ok, true);
    assert.deepEqual(
      (s2 as { value: Array<{ playerId: number }> }).value.map((m) => m.playerId),
      (s1 as { value: Array<{ playerId: number }> }).value.map((m) => m.playerId),
    );
  });

  it("ekran görüntüsü olmayan oyuncunun ID kartında Discord avatarı küçük resim olur", () => {
    const p = findActiveByUser(db, GUILD, "u1")!;
    const embed = buildIdCardEmbed(p, "https://cdn.discordapp.com/avatars/u1/x.png").toJSON();
    assert.equal(embed.image, undefined);
    assert.equal(embed.thumbnail?.url, "https://cdn.discordapp.com/avatars/u1/x.png");
  });
});

describe("ELO/Ranked kayıt penceresi", () => {
  it("isim, ID ve mevki alanları geçerli bir Discord formu oluşturur", async () => {
    const { buildSelfRegisterModal } = await import("../src/kayit/selfRegister.ts");
    const modal = buildSelfRegisterModal("elo:kayitform").toJSON();
    assert.equal(modal.custom_id, "elo:kayitform");
    const ids = (modal.components as unknown as Array<{ component: { custom_id: string } }>).map((c) => c.component.custom_id);
    assert.deepEqual(ids, ["isim", "id", "mevki"]);
  });
});

describe("başvuruda kimin ID'si sorulur (2026-10-09)", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "kayitsiz-id-"));
    db = openDatabase(dir);
    insertApproved(db, { guildId: GUILD, discordUserId: "kayitli", gameName: "Ali", gameId: "#aaa111", position: null, addedBy: "cap" });
    insertPending(db, { guildId: GUILD, discordUserId: "bekleyen", gameName: "Veli", gameId: "#bbb222", avatarPath: "x.png" });
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("onaylı kayıtlıdan ID istenmez; kayıtsız ve onay bekleyenden istenir", () => {
    assert.deepEqual(playersNeedingIdentity(db, GUILD, ["kayitli", "yeni", "bekleyen"], new Set()), ["yeni", "bekleyen"]);
  });

  it("düzenlemede kadroda zaten olan sorulmaz", () => {
    assert.deepEqual(playersNeedingIdentity(db, GUILD, ["kayitli", "yeni", "eski"], new Set(["eski"])), ["yeni"]);
  });

  it("başvuru cevabındaki ID Değiştir butonu başvuruya bağlı", () => {
    const row = teamIdChangeRow(42).toJSON();
    const button = row.components[0] as { custom_id: string; label: string };
    assert.equal(button.custom_id, "kimlik:takim:42");
    assert.equal(button.label, "ID Değiştir");
  });
});
