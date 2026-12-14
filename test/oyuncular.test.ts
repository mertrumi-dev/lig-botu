import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { slashCommands } from "../src/discord/commands/index.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { insertApproved, insertPending } from "../src/db/players.ts";
import { listRegisteredPlayers, playersCsv } from "../src/kayit/export.ts";
import { setLevel } from "../src/logger.ts";

describe("/oyuncular: kayıtlı oyuncu listesi", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-oyuncular-test-"));
    db = openDatabase(dir);
    insertApproved(db, { guildId: "g", discordUserId: "2", gameName: "Zeki", gameId: "#z1", position: "fw", addedBy: "x" });
    insertApproved(db, { guildId: "g", discordUserId: "1", gameName: "Ali, \"Kral\"", gameId: "#a1", position: null, addedBy: "x" });
    insertPending(db, { guildId: "g", discordUserId: "3", gameName: "Bekleyen", gameId: "#b1", avatarPath: "" });
    insertApproved(db, { guildId: "baska", discordUserId: "4", gameName: "Diger", gameId: "#d1", position: null, addedBy: "x" });
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("yalnızca bu sunucunun onaylı oyuncuları, isme göre sıralı", () => {
    const rows = listRegisteredPlayers(db, "g");
    assert.deepEqual(rows.map((r) => r.gameId), ["#a1", "#z1"]);
    assert.equal(rows[1]!.teamName, null);
  });

  it("CSV: başlık + satırlar, virgül/tırnak kaçışı, BOM", () => {
    const csv = playersCsv(listRegisteredPlayers(db, "g"));
    assert.ok(csv.startsWith("﻿Oyun içi isim,Oyun ID,Mevki,Takım,Discord ID,Kayıt tarihi\n"));
    assert.ok(csv.includes('"Ali, ""Kral""",#a1,,,1,'));
    assert.ok(csv.includes("Zeki,#z1,FW,,2,"));
  });

  it("komut kayıtlı", () => {
    assert.ok(slashCommands.some((c) => c.data.name === "oyuncular"));
  });
});

