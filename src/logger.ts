// Küçük, bağımlılıksız logger.
// Konsola yazar; enableFile() çağrılırsa aynı satırları bir dosyaya da ekler.
// Sır içerebilecek şeyleri (token, .env değerleri) buraya asla vermeyin.

import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { WriteStream } from "node:fs";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let currentLevel: LogLevel = "info";
let fileStream: WriteStream | null = null;

export function setLevel(level: LogLevel): void {
  currentLevel = level;
}

export function isLogLevel(value: string): value is LogLevel {
  return value in LEVEL_ORDER;
}

export function enableFile(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  fileStream = createWriteStream(path, { flags: "a" });
  fileStream.on("error", (err) => {
    fileStream = null;
    console.error(`[logger] log dosyasına yazılamadı, dosya loglama kapatıldı: ${err.message}`);
  });
}

export function closeFile(): void {
  fileStream?.end();
  fileStream = null;
}

type Meta = Record<string, unknown>;

function serializeMeta(meta: Meta | undefined): string {
  if (!meta || Object.keys(meta).length === 0) return "";
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    out[key] = value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;
  }
  try {
    return " " + JSON.stringify(out);
  } catch {
    return " [meta serileştirilemedi]";
  }
}

function write(level: LogLevel, message: string, meta?: Meta): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[currentLevel]) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}${serializeMeta(meta)}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
  fileStream?.write(line + "\n");
}

export const log = {
  debug: (message: string, meta?: Meta) => write("debug", message, meta),
  info: (message: string, meta?: Meta) => write("info", message, meta),
  warn: (message: string, meta?: Meta) => write("warn", message, meta),
  error: (message: string, meta?: Meta) => write("error", message, meta),
};
