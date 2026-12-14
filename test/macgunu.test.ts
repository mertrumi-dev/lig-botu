import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { openDatabase } from "../src/db/index.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { renderMatchDayImage, type MatchDayTeam } from "../src/gorsel/macgunu.ts";
import { setLevel } from "../src/logger.ts";
import { matchDayTeam } from "../src/saat/daily.ts";

function pngSize(buf: Buffer): { w: number; h: number } {
  assert.equal(buf.toString("latin1", 1, 4), "PNG", "PNG imzası");
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const team = (name: string, n: number): MatchDayTeam => ({
  name,
  logoPath: null,
  roster: Array.from({ length: n }, (_, i) => ({ name: `Oyuncu ${i}`, position: i === 0 ? "gk" : i === 1 ? null : "fw", role: i === 0 ? "c1" : i === 1 ? "c2" : "player" })),
});

describe("günün maçları görseli", () => {
  it("saat ve ertelendi halleri çizilir; kadro uzadıkça görsel uzar; logo/kadro yoksa da çizilir", async () => {
    const base = { leagueName: "1. Lig", seasonNumber: 1, round: 3 };
    const short = pngSize(await renderMatchDayImage({ ...base, home: team("Kartal Spor", 4), away: team("Aslanlar FC", 3), status: { kind: "time", time: "23:00", note: null } }));
    assert.equal(short.w, 1200);
    const long = pngSize(await renderMatchDayImage({ ...base, home: team("Kartal Spor", 7), away: team("Çok Uzun Bir Takım Adı Futbol Kulübü", 5), status: { kind: "time", time: "00:15", note: "Saat yetkili tarafından belirlendi" } }));
    assert.ok(long.h > short.h, `7 kişilik kadro daha uzun (${short.h} → ${long.h})`);
    const postponed = pngSize(await renderMatchDayImage({ ...base, seasonNumber: null, home: team("A", 0), away: { name: "B", logoPath: "/yok/logo.png", roster: [] }, status: { kind: "postponed", byTeamName: "A" } }));
    assert.equal(postponed.w, 1200);
  });

  it("takım verisi: logo tam yolu, kadro C1 → C2 → oyuncular, mevkiler", () => {
    setLevel("error");
    const dir = mkdtempSync(join(tmpdir(), "lig-macgunu-"));
    const db = openDatabase(dir);
    try {
      const seasonId = getOrCreateSeason(db, "g", 1).id;
      const ids = ["fw", "gk", "def"].map((pos, i) => {
        const p = insertPending(db, { guildId: "g", discordUserId: `u${i}`, gameName: `O${i}`, gameId: `#id${i}`, avatarPath: "x", position: pos as "fw" | "gk" | "def" });
        approve(db, p.id, "s");
        return p.id;
      });
      const app = createApplication(db, { seasonId, guildId: "g", name: "Kartal", nameKey: "kartal", logoPath: "logos/k.png", submittedBy: "u0", roster: [{ playerId: ids[0]!, role: "player" }, { playerId: ids[1]!, role: "c1" }, { playerId: ids[2]!, role: "c2" }] });
      approveApplication(db, app.id, "s");
      const t = matchDayTeam(db, "/veri", app.id, "?");
      assert.equal(t.name, "Kartal");
      assert.ok(t.logoPath?.endsWith(join("uploads", "logos", "k.png")) || t.logoPath?.includes("k.png"), String(t.logoPath));
      assert.deepEqual(t.roster.map((r) => [r.name, r.role, r.position]), [["O1", "c1", "gk"], ["O2", "c2", "def"], ["O0", "player", "fw"]]);
      assert.equal(matchDayTeam(db, "/veri", 999, "Bilinmeyen").name, "Bilinmeyen");
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

