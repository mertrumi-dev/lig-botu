// Yetkili "Kayıt Sil" (2026-10-09): takımdaki / kurası çekilmiş turnuvadaki oyuncu silinmez; silinen kayıt satırı durur ama
// Discord hesabı ve oyun ID'si serbest kalır, açık turnuva başvurusu ve bekleyen isim/ID talebi temizlenir.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createIdentityRequest, findPendingIdentityRequest } from "../src/db/identity.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { findActiveByUser, findById, insertApproved } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { createApplication } from "../src/db/teams.ts";
import { addEntry, createTournament, hasEntry } from "../src/db/turnuva.ts";
import { removalProblems, removeRegistration } from "../src/kayit/remove.ts";
import { setLevel } from "../src/logger.ts";

const G = "g";
const CH = { applyChannelId: "a", fixtureChannelId: "f", matchChannelId: "m" };

describe("kayıt silme", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "kayitsil-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const add = (u: string, id: string) => insertApproved(db, { guildId: G, discordUserId: u, gameName: u, gameId: id, position: null, addedBy: "y" });

  it("takımdaki oyuncu silinemez (önce fesih)", () => {
    const season = getOrCreateSeason(db, G, 1);
    const [c1, c2, p] = [add("c1", "#aaa001"), add("c2", "#aaa002"), add("p1", "#aaa003")];
    createApplication(db, {
      seasonId: season.id, guildId: G, name: "Takım", nameKey: "takim", logoPath: "x.png", submittedBy: "c1",
      roster: [{ playerId: c1.id, role: "c1" }, { playerId: c2.id, role: "c2" }, { playerId: p.id, role: "player" }],
    });
    assert.match(removalProblems(db, p).join(), /Zorunlu Fesih/);
    assert.match(removalProblems(db, c1).join(), /kaptanı \(C1\)/);
  });

  it("takımsız oyuncu silinir: hesap ve ID serbest kalır, açık turnuvadan ve bekleyen talepten çıkar, satır durur", () => {
    const p = add("solo", "#bbb001");
    const t = createTournament(db, { guildId: G, seasonId: null, name: "1v1", createdBy: "y", ...CH });
    addEntry(db, t.id, p.id);
    createIdentityRequest(db, { playerId: p.id, seasonNumber: 1, newName: "Yeni", newId: null, reason: "deneme" });
    assert.deepEqual(removalProblems(db, p), []);

    const r = removeRegistration(db, p.id, "yetkili");
    assert.deepEqual(r, { removed: true, tournamentIds: [t.id] });
    assert.equal(findActiveByUser(db, G, "solo"), null);
    assert.equal(findById(db, p.id)?.status, "rejected", "satır silinmez (eski maçlar bozulmasın)");
    assert.equal(hasEntry(db, t.id, p.id), false);
    assert.equal(findPendingIdentityRequest(db, p.id), null);
    assert.equal(removeRegistration(db, p.id, "yetkili").removed, false, "ikinci basış bir şey yapmaz");
    // Aynı kişi aynı ID ile yeniden kaydolabilir
    assert.equal(add("solo", "#bbb001").status, "approved");
  });

  it("kurası çekilmiş turnuvadaki oyuncu silinemez", () => {
    const p = add("tv", "#ccc001");
    const t = createTournament(db, { guildId: G, seasonId: null, name: "Kapalı 1v1", createdBy: "y", ...CH });
    addEntry(db, t.id, p.id);
    db.prepare("UPDATE tournaments SET status = 'running' WHERE id = ?").run(t.id);
    assert.match(removalProblems(db, p).join(), /Kapalı 1v1/);
  });
});
