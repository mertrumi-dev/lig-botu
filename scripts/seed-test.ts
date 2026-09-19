// Test verisi: sahte kayıtlı oyuncular ve onaylı takımlar (lig akışını gerçek hesap toplamadan denemek için).
//   npm run seed:test                         → 5 takım × 4 oyuncu ekler (mevcut sezona)
//   npm run seed:test -- --takim 3 --oyuncu 5 → 3 takım × 5 oyuncu (takım 1-10, oyuncu 4-7)
//   npm run seed:test -- --kaptan ID1,ID2      → gerçek (kayıtlı) kullanıcılar sırayla 1., 2. takımın C1 kaptanı olur (canlı test)
//   npm run seed:test -- --temizle            → test verisini ve ona bağlı ligleri/fikstürü siler
// Sahte oyuncuların Discord hesabı yoktur: rol/takma ad/DM işlemleri onlara uygulanamaz, kartlarda etiketleri boş görünür.
// Bot çalışırken de çalıştırılabilir (SQLite aynı dosya, kısa işlem).

import { loadConfig } from "../src/config.ts";
import { openDatabase } from "../src/db/index.ts";
import { approve, findActiveByUser, insertPending } from "../src/db/players.ts";
import { getCurrentSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication, findActiveByPlayer } from "../src/db/teams.ts";
import { POSITION_KEYS } from "../src/kayit/positions.ts";
import { log, setLevel } from "../src/logger.ts";
import { teamNameKey } from "../src/takim/validation.ts";

/** Sahte Discord ID'leri bu önekle başlar; temizlik buna göre yapılır. Gerçek ID'lerle çakışmaz. */
const FAKE_ID_PREFIX = "9000000000000000";
const TEAM_NAMES = [
  "Test Kartallar", "Test Aslanlar", "Test Boğalar", "Test Kurtlar", "Test Şahinler",
  "Test Yunuslar", "Test Kaplanlar", "Test Ayılar", "Test Atmacalar", "Test Panterler",
];

/** --takim N / --oyuncu M seçeneği; verilmemişse varsayılan. Sınır dışı değer hata. */
function readOption(name: string, fallback: number, min: number, max: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const value = Number.parseInt(process.argv[i + 1] ?? "", 10);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} için ${min}-${max} arasında bir sayı verin.`);
  }
  return value;
}

function main(): void {
  setLevel("warn");
  const config = loadConfig();
  const db = openDatabase(config.dataDir);
  const guildId = config.discordGuildId;
  const clean = process.argv.includes("--temizle");

  try {
    if (clean) {
      const players = db
        .prepare("SELECT id FROM players WHERE guild_id = ? AND discord_user_id LIKE ?")
        .all(guildId, `${FAKE_ID_PREFIX}%`) as Array<{ id: number }>;
      if (players.length === 0) return void console.log("Silinecek test verisi yok.");
      const ids = players.map((p) => p.id);
      const ph = ids.map(() => "?").join(", ");
      db.exec("BEGIN");
      const apps = db
        .prepare(`SELECT DISTINCT team_application_id AS id FROM team_members WHERE player_id IN (${ph})`)
        .all(...ids) as Array<{ id: number }>;
      const appIds = apps.map((a) => a.id);
      let leagues = 0;
      if (appIds.length > 0) {
        const aph = appIds.map(() => "?").join(", ");
        leagues = Number(
          db.prepare(`DELETE FROM leagues WHERE id IN (SELECT league_id FROM league_teams WHERE team_application_id IN (${aph}))`).run(...appIds).changes,
        );
        db.prepare(`DELETE FROM team_applications WHERE id IN (${aph})`).run(...appIds); // team_members CASCADE
      }
      db.prepare(`DELETE FROM players WHERE id IN (${ph})`).run(...ids);
      db.exec("COMMIT");
      console.log(`Temizlendi: ${ids.length} oyuncu, ${appIds.length} takım, ${leagues} lig (fikstürleriyle).`);
      return;
    }

    const season = getCurrentSeason(db, guildId);
    if (!season) throw new Error("Sezon yok. Önce Discord'da /basvuru ac sezon:<numara>.");
    const existing = db.prepare("SELECT COUNT(*) AS n FROM players WHERE guild_id = ? AND discord_user_id LIKE ?").get(guildId, `${FAKE_ID_PREFIX}%`) as { n: number };
    if (existing.n > 0) throw new Error("Test verisi zaten var. Önce: npm run seed:test -- --temizle");
    const TEAMS = TEAM_NAMES.slice(0, readOption("takim", 5, 1, TEAM_NAMES.length));
    const PLAYERS_PER_TEAM = readOption("oyuncu", 4, 4, 7); // C1 + C2 + 2..5 oyuncu
    // --kaptan ID[,ID2,...]: gerçek (onaylı kayıtlı) kullanıcılar sırayla 1., 2., ... takımın C1 kaptanı olur.
    const captainArg = process.argv.indexOf("--kaptan");
    const captainPlayerIds: number[] = [];
    if (captainArg !== -1) {
      for (const userId of (process.argv[captainArg + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
        const me = findActiveByUser(db, guildId, userId);
        if (!me || me.status !== "approved") throw new Error(`--kaptan: ${userId} için onaylı kayıt yok.`);
        if (findActiveByPlayer(db, season.id, me.id)) throw new Error(`--kaptan: ${userId} bu sezon zaten bir takımda.`);
        captainPlayerIds.push(me.id);
      }
      if (captainPlayerIds.length > TEAMS.length) throw new Error("--kaptan: takım sayısından fazla kaptan verildi.");
    }

    let n = 0;
    for (const [teamIndex, name] of TEAMS.entries()) {
      const roster: Array<{ playerId: number; role: "c1" | "c2" | "player" }> = [];
      for (let i = 0; i < PLAYERS_PER_TEAM; i++) {
        const realCaptain = captainPlayerIds[teamIndex];
        if (i === 0 && realCaptain !== undefined) {
          roster.push({ playerId: realCaptain, role: "c1" }); // gerçek kullanıcı C1 kaptan
          continue;
        }
        n += 1;
        const nn = String(n).padStart(2, "0");
        const p = insertPending(db, {
          guildId,
          discordUserId: `${FAKE_ID_PREFIX}${nn}`,
          gameName: `TestOyuncu${nn}`,
          gameId: `#test${nn}`,
          avatarPath: "uploads/players/test-yok.png",
          position: POSITION_KEYS[i % POSITION_KEYS.length]!, // takım içinde sırayla gk, def, os, fw (haftanın takımı testi için)
        });
        approve(db, p.id, "seed");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
      }
      const app = createApplication(db, {
        seasonId: season.id,
        guildId,
        name,
        nameKey: teamNameKey(name),
        logoPath: "uploads/teams/test-yok.png",
        submittedBy: roster[0] ? `${FAKE_ID_PREFIX}${String(n - PLAYERS_PER_TEAM + 1).padStart(2, "0")}` : "seed",
        roster,
      });
      approveApplication(db, app.id, "seed");
      console.log(`+ ${name} (#${app.id}) — ${PLAYERS_PER_TEAM} oyuncu`);
    }
    console.log(`Sezon ${season.number}: ${TEAMS.length} onaylı test takımı, ${n} sahte oyuncu eklendi. Silmek için: npm run seed:test -- --temizle`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (err) {
  log.error((err as Error).message);
  process.exitCode = 1;
}
