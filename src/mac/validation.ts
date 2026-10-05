// Maç sonucu girişleri için saf doğrulama: skor, istatistik sayıları, kanıt dosyaları.

import type { Validation } from "../kayit/validation.ts";

export const SCORE_MAX = 99;
export const STAT_MAX = 99;
export const SCREENSHOTS_REQUIRED = 2;
export const VIDEOS_MAX = 10;
export const MEDIA_MAX_BYTES = 25 * 1024 * 1024;

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/x-matroska", "video/mpeg"]);

/** "5-2", "5 - 2", "5:2" → [5, 2]. */
export function parseScore(raw: string): Validation<readonly [number, number]> {
  const m = raw.trim().match(/^(\d{1,2})\s*[-:–]\s*(\d{1,2})$/);
  if (!m) return { ok: false, error: "Skoru `5-2` biçiminde yaz (ev sahibi - deplasman)." };
  const home = Number.parseInt(m[1]!, 10);
  const away = Number.parseInt(m[2]!, 10);
  if (home > SCORE_MAX || away > SCORE_MAX) return { ok: false, error: `Skor en fazla ${SCORE_MAX} olabilir.` };
  return { ok: true, value: [home, away] };
}

/** Gol/asist/CS: boş = 0; 0-99 tam sayı. */
export function parseStat(raw: string, label: string): Validation<number> {
  const t = raw.trim();
  if (t === "") return { ok: true, value: 0 };
  if (!/^\d{1,2}$/.test(t)) return { ok: false, error: `${label} 0-${STAT_MAX} arası bir sayı olmalı.` };
  return { ok: true, value: Number.parseInt(t, 10) };
}

function baseType(contentType: string | null): string {
  return (contentType ?? "").split(";")[0]!.trim().toLowerCase();
}

export function isImageType(contentType: string | null): boolean {
  return IMAGE_TYPES.has(baseType(contentType));
}

export function isVideoType(contentType: string | null): boolean {
  return VIDEO_TYPES.has(baseType(contentType));
}

export function mediaExtension(contentType: string | null, fallbackName: string): string {
  const t = baseType(contentType);
  const map: Record<string, string> = {
    "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
    "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-matroska": "mkv", "video/mpeg": "mpeg",
  };
  if (map[t]) return map[t]!;
  const dot = fallbackName.lastIndexOf(".");
  const ext = dot > 0 ? fallbackName.slice(dot + 1) : "";
  return /^[a-z0-9]{1,5}$/i.test(ext) ? ext.toLowerCase() : "bin";
}

/**
 * Kopma, "tekrar oynatılsın": maç sıradaki paylaşılacak haftaya alınır (o haftanın saat ayarlamasına girsin). Oynandığı hafta esas
 * (ertelenip kaymış olabilir); karar gecikip sonraki hafta(lar) paylaşıldıysa son paylaşılandan sonrası. Kayacak hafta yoksa null. (saf)
 */
export function replayRound(playRound: number, lastPostedRound: number, lastRound: number): number | null {
  const round = Math.max(playRound, lastPostedRound) + 1;
  return round > lastRound ? null : round;
}

/** Takımın KK sayısı: skor − girilen goller (negatif olamaz; olursa 0 ve uyarı). */
export function ownGoals(teamScore: number, goalsEntered: number): number {
  return Math.max(0, teamScore - goalsEntered);
}
