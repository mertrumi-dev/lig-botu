// Slash komutlarını Discord'a (yalnızca yapılandırılmış sunucuya) kaydeder.
// Bot açılışında ÇALIŞMAZ; komut listesi değiştiğinde elle çalıştırılır:  npm run deploy
// Sunucuya özel kayıt anında görünür (global kayıt bir saate kadar gecikebilir).

import { REST, Routes } from "discord.js";
import { ConfigError, loadConfig } from "./config.ts";
import { slashCommands } from "./discord/commands/index.ts";
import { log } from "./logger.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const body = slashCommands.map((command) => command.data);

  const rest = new REST({ version: "10" }).setToken(config.discordToken);
  const result = (await rest.put(Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId), {
    body,
  })) as Array<{ name: string }>;

  log.info("Komutlar sunucuya kaydedildi", {
    guildId: config.discordGuildId,
    count: result.length,
    names: result.map((c) => c.name),
  });
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    log.error(err.message);
  } else {
    log.error("Komut kaydı başarısız", { err });
  }
  process.exitCode = 1;
});
