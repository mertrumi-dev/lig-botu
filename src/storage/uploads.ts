// Discord'a yüklenen dosyaları yerel diske kaydeder.
// Neden: Discord'un dosya linkleri süreli; kalıcı kayıt için dosyanın kendisi bizde durmalı.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "../logger.ts";

const DOWNLOAD_TIMEOUT_MS = 15_000;

export class UploadError extends Error {
  override readonly name = "UploadError";
}

export interface SavedUpload {
  /** DATA_DIR'e göre göreli yol (veritabanında bu saklanır). */
  readonly relativePath: string;
  /** Diskteki tam yol. */
  readonly absolutePath: string;
  readonly bytes: number;
}

/**
 * URL'deki dosyayı indirir ve dataDir/uploads/<subdir>/<fileName> olarak kaydeder.
 * maxBytes aşılırsa indirme yarıda kesilir ve UploadError fırlatılır.
 */
export async function saveUploadFromUrl(
  dataDir: string,
  subdir: string,
  fileName: string,
  url: string,
  maxBytes: number,
): Promise<SavedUpload> {
  const dir = join(dataDir, "uploads", subdir);
  mkdirSync(dir, { recursive: true });

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (err) {
    log.warn("Dosya indirilemedi (ağ)", { err, subdir, fileName });
    throw new UploadError("Dosya indirilemedi, lütfen tekrar deneyin.");
  }
  if (!response.ok || !response.body) {
    log.warn("Dosya indirilemedi (HTTP)", { status: response.status, subdir, fileName });
    throw new UploadError("Dosya indirilemedi, lütfen tekrar deneyin.");
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new UploadError(`Dosya çok büyük (en fazla ${Math.floor(maxBytes / 1024 / 1024)} MB).`);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof UploadError) throw err;
    // Bağlantı indirme ortasında koparsa (ECONNRESET, zaman aşımı) genel hata yerine "tekrar dene" denir.
    log.warn("Dosya indirilemedi (aktarım yarıda kesildi)", { err, subdir, fileName });
    throw new UploadError("Dosya indirilemedi, lütfen tekrar deneyin.");
  } finally {
    reader.releaseLock();
  }
  if (total === 0) throw new UploadError("Yüklenen dosya boş.");

  const absolutePath = join(dir, fileName);
  writeFileSync(absolutePath, Buffer.concat(chunks));
  const relativePath = join("uploads", subdir, fileName).replaceAll("\\", "/");
  log.debug("Dosya kaydedildi", { relativePath, bytes: total });
  return { relativePath, absolutePath, bytes: total };
}

export function uploadAbsolutePath(dataDir: string, relativePath: string): string {
  return join(dataDir, relativePath);
}
