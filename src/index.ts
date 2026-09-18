// Giriş noktası. Başlangıç sırası:
//   1. config (.env) → 2. logger → 3. veritabanı + migration → 4. Discord istemcisi
//   → 5. dispatcher (tek listener) → 6. login → 7. hazır → 8. haftalık paylaşım döngüsü
// Kapanış: SIGINT/SIGTERM (Ctrl+C) → Discord bağlantısı kapatılır → veritabanı kapatılır → çıkış.

import { Events } from "discord.js";
import { join } from "node:path";
import { ConfigError, loadConfig } from "./config.ts";
import { openDatabase } from "./db/index.ts";
import { createClient } from "./discord/client.ts";
import { registerInteractionDispatcher } from "./discord/interactions.ts";
import type { AppContext } from "./discord/types.ts";
import { startScheduler, stopScheduler } from "./lig/scheduler.ts";
import { closeFile, enableFile, log, setLevel } from "./logger.ts";

const SHUTDOWN_TIMEOUT_MS = 5_000;

async function main(): Promise<void> {
  const config = loadConfig();
  setLevel(config.logLevel);
  enableFile(join(config.dataDir, "logs", "bot.log"));
  log.info("Bot başlatılıyor", { node: process.version, pid: process.pid, dataDir: config.dataDir });

  const db = openDatabase(config.dataDir);
  const client = createClient();
  const ctx: AppContext = { config, db, client, startedAt: Date.now() };

  registerInteractionDispatcher(ctx);
  client.once(Events.ClientReady, () => startScheduler(ctx));

  let shuttingDown = false;
  const shutdown = (reason: string, exitCode = 0): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("Kapanış başladı", { reason });
    stopScheduler();

    // Kapanış takılırsa (ör. ağ) süreci yine de bitir.
    const forceExit = setTimeout(() => {
      log.error("Kapanış zaman aşımına uğradı, zorla çıkılıyor");
      process.exit(exitCode || 1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    void (async () => {
      try {
        await client.destroy();
        log.info("Discord bağlantısı kapatıldı");
      } catch (err) {
        log.error("Discord bağlantısı kapatılırken hata", { err });
      }
      try {
        db.close();
        log.info("Veritabanı kapatıldı");
      } catch (err) {
        log.error("Veritabanı kapatılırken hata", { err });
      }
      log.info("Kapanış tamamlandı");
      closeFile();
      process.exit(exitCode);
    })();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    log.error("Yakalanmamış promise reddi", { err: reason instanceof Error ? reason : new Error(String(reason)) });
  });
  process.on("uncaughtException", (err) => {
    log.error("Yakalanmamış istisna, bot kapatılıyor", { err });
    shutdown("uncaughtException", 1);
  });

  try {
    await client.login(config.discordToken);
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === "TokenInvalid") {
      log.error("Discord token geçersiz. .env dosyasındaki DISCORD_TOKEN değerini kontrol edin.");
    } else {
      log.error("Discord'a giriş yapılamadı", { err });
    }
    db.close();
    closeFile();
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
  } else {
    console.error("Başlatma hatası:", err);
  }
  process.exit(1);
});
