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
import { membersIntentAllowed, registerAutorole } from "./kayit/autorole.ts";
import type { AppContext } from "./discord/types.ts";
import { startScheduler, stopScheduler } from "./lig/scheduler.ts";
import { resumeDemo, stopDemoLoop } from "./demo/engine.ts";
import { closeFile, enableFile, log, setLevel } from "./logger.ts";

/** Ayar/token hatası çıkış kodu: run-bot.cmd bu kodda 5 dk bekler (boşuna yeniden denemesin). */
const CONFIG_EXIT_CODE = 78;

const SHUTDOWN_TIMEOUT_MS = 5_000;

async function main(): Promise<void> {
  const config = loadConfig();
  setLevel(config.logLevel);
  enableFile(join(config.dataDir, "logs", "bot.log"));
  log.info("Bot başlatılıyor", { node: process.version, pid: process.pid, dataDir: config.dataDir });

  const db = openDatabase(config.dataDir);
  // Ayrıcalıklı üye intent'i yalnızca geliştirici panelinde açıksa istenir; kapalıyken istemek girişi tamamen düşürürdü.
  const withMembers = await membersIntentAllowed(config.discordToken);
  if (!withMembers) log.warn("Server Members Intent kapalı: herkese otomatik oyuncu rolü verilmeyecek (Discord geliştirici paneli → Bot)");
  const client = createClient(withMembers);
  const ctx: AppContext = { config, db, client, startedAt: Date.now() };

  registerInteractionDispatcher(ctx);
  if (withMembers) registerAutorole(ctx);
  client.once(Events.ClientReady, () => {
    startScheduler(ctx);
    resumeDemo(ctx); // demo oynuyorsa kaldığı yerden sürer; demo sürerken etiketler kapalı
  });

  let shuttingDown = false;
  const shutdown = (reason: string, exitCode = 0): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("Kapanış başladı", { reason });
    stopScheduler();
    stopDemoLoop();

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
    const badToken = code === "TokenInvalid";
    if (badToken) {
      log.error("Discord token geçersiz. .env dosyasındaki DISCORD_TOKEN değerini kontrol edin (deploy/switch-bot.ps1).");
    } else {
      log.error("Discord'a giriş yapılamadı", { err });
    }
    try {
      await client.destroy();
    } catch {
      // giriş yapılamadığı için zaten bağlantı yok
    }
    db.close();
    closeFile();
    // 78: ayar/token hatası — çalıştırıcı bu kodda uzun bekler (10 sn'lik döngüyle Discord'u zorlamamak için).
    // Çıkış 250 ms geciktirilir: log dosyası kapanırken process.exit çağırmak libuv'da çökmeye yol açıyordu.
    setTimeout(() => process.exit(badToken ? CONFIG_EXIT_CODE : 1), 250);
    return;
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(CONFIG_EXIT_CODE);
  }
  console.error("Başlatma hatası:", err);
  process.exit(1);
});
