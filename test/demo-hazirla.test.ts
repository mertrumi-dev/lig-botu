// Demo "Hazırla" koruması: sunucuda gerçek oyuncu kaydı (bekleyen/onaylı) ya da bu sezonun takım başvurusu varken demo hazırlanmaz.
// Koruma Discord'a dokunmadan önce çalışır. Geçilirse hazırlık rol üyelerini toplamaya geçer; burada üye listesi boş olduğundan
// "yeterli üye bulunamadı" ile durur (hiçbir şey yazılmaz).

import assert from "node:assert/strict";
import { Collection, type Guild } from "discord.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { approve, insertPending, reject } from "../src/db/players.ts";
import { getOrCreateSeason, setApplicationsOpen } from "../src/db/seasons.ts";
import { createApplication } from "../src/db/teams.ts";
import { DemoError, prepareDemo } from "../src/demo/prepare.ts";
import { getDemo } from "../src/demo/state.ts";
import type { AppContext } from "../src/discord/types.ts";

const REAL = { name: "DemoError", message: /gerçek oyuncu kaydı ya da bu sezonun takım başvurusu var/ };
const NO_MEMBERS = { name: "DemoError", message: /yeterli üye bulunamadı/ };

describe("Demo Hazırla: gerçek kayıt / başvuru varken reddedilir", () => {
  let dir: string;
  let db: Database;
  let ctx: AppContext;
  const guild = (id: string) => ({ id, members: { list: async () => new Collection() } }) as unknown as Guild;
  const openSeason = (guildId: string, number = 1) => {
    const s = getOrCreateSeason(db, guildId, number);
    setApplicationsOpen(db, s.id, true);
    return s.id;
  };
  const register = (guildId: string, user: string) => insertPending(db, { guildId, discordUserId: user, gameName: `Oyuncu${user}`, gameId: `#${user}`, avatarPath: "x" });
  const team = (seasonId: number, guildId: string, name: string) => createApplication(db, { seasonId, guildId, name, nameKey: name.toLocaleLowerCase("tr-TR"), logoPath: "l", submittedBy: "x", roster: [] });

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "lig-demo-hazirla-"));
    db = openDatabase(dir);
    ctx = { db, config: { dataDir: dir } } as unknown as AppContext;
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gerçek veri yoksa engel yok: reddedilmiş kayıt, başka sunucunun kaydı, eski sezonun başvurusu sayılmaz", async () => {
    const g = "g1";
    team(getOrCreateSeason(db, g, 1).id, g, "Eski Takım");
    openSeason(g, 2);
    assert.ok(reject(db, register(g, "r1").id, "s", "test"));
    register("baska", "o1");
    await assert.rejects(prepareDemo(ctx, guild(g), "rol", "u"), NO_MEMBERS);
    assert.equal(getDemo(db, g), null);
  });

  it("bekleyen ya da onaylı oyuncu kaydı varken reddedilir; demo oluşmaz", async () => {
    const g = "g2";
    openSeason(g);
    const p = register(g, "p1");
    await assert.rejects(prepareDemo(ctx, guild(g), "rol", "u"), REAL);
    assert.ok(approve(db, p.id, "s"));
    await assert.rejects(prepareDemo(ctx, guild(g), "rol", "u"), REAL);
    assert.equal(getDemo(db, g), null);
  });

  it("bu sezonun takım başvurusu varken reddedilir", async () => {
    const g = "g3";
    team(openSeason(g), g, "Gerçek FK");
    await assert.rejects(prepareDemo(ctx, guild(g), "rol", "u"), REAL);
    assert.equal(getDemo(db, g), null);
  });

  it("önceki kontroller önce gelir: başvurular kapalıysa onu söyler", async () => {
    const g = "g4";
    getOrCreateSeason(db, g, 1);
    register(g, "p2");
    await assert.rejects(prepareDemo(ctx, guild(g), "rol", "u"), (err: unknown) => err instanceof DemoError && /başvurularını aç/.test(err.message));
  });
});
