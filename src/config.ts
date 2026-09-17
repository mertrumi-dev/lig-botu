// Ortam değişkenlerini okur ve doğrular.
// Tek doğruluk kaynağı: .env dosyası (yoksa sistem ortam değişkenleri).
// Değerler asla loglanmaz; hata mesajlarında yalnızca değişken İSİMLERİ geçer.

import { resolve } from "node:path";
import { isLogLevel, type LogLevel } from "./logger.ts";

export interface Config {
  readonly discordToken: string;
  readonly discordClientId: string;
  readonly discordGuildId: string;
  readonly dataDir: string;
  readonly logLevel: LogLevel;
}

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

const SNOWFLAKE = /^\d{17,20}$/;

function loadDotEnv(): void {
  try {
    process.loadEnvFile(resolve(process.cwd(), ".env"));
  } catch (err) {
    // Dosya yoksa sorun değil (değerler sistemden gelebilir); başka bir hata ise yüzeye çıkar.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

function readTrimmed(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function loadConfig(): Config {
  loadDotEnv();

  const missing: string[] = [];
  const invalid: string[] = [];

  const discordToken = readTrimmed("DISCORD_TOKEN");
  if (!discordToken) missing.push("DISCORD_TOKEN");

  const discordClientId = readTrimmed("DISCORD_CLIENT_ID");
  if (!discordClientId) missing.push("DISCORD_CLIENT_ID");
  else if (!SNOWFLAKE.test(discordClientId)) invalid.push("DISCORD_CLIENT_ID (17-20 haneli sayı olmalı)");

  const discordGuildId = readTrimmed("DISCORD_GUILD_ID");
  if (!discordGuildId) missing.push("DISCORD_GUILD_ID");
  else if (!SNOWFLAKE.test(discordGuildId)) invalid.push("DISCORD_GUILD_ID (17-20 haneli sayı olmalı)");

  const rawLogLevel = readTrimmed("LOG_LEVEL") ?? "info";
  if (!isLogLevel(rawLogLevel)) invalid.push("LOG_LEVEL (debug | info | warn | error olmalı)");

  if (missing.length > 0 || invalid.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`Eksik: ${missing.join(", ")}`);
    if (invalid.length > 0) parts.push(`Hatalı: ${invalid.join(", ")}`);
    throw new ConfigError(`Yapılandırma hatası — ${parts.join(" | ")}. ".env.example" dosyasına bakın.`);
  }

  return {
    discordToken: discordToken!,
    discordClientId: discordClientId!,
    discordGuildId: discordGuildId!,
    dataDir: resolve(process.cwd(), readTrimmed("DATA_DIR") ?? "./data"),
    logLevel: rawLogLevel as LogLevel,
  };
}
