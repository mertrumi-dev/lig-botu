// Lig formu doğrulama kuralları. Saf fonksiyonlar; Discord'a bağımlı değil.

import type { Validation } from "../kayit/validation.ts";

export const LEAGUE_NAME_MIN = 2;
export const LEAGUE_NAME_MAX = 32;
export const LEAGUE_TEAMS_MIN = 2;
/** Discord seçim listesi en fazla 25 seçenek gösterir; lig de en fazla bu kadar takım alır. */
export const LEAGUE_TEAMS_MAX = 25;

/** Her takımın devre başına hakları; saat ayarlamadaki Hükmen Ver / Ertele butonları sayar (cevapsızlık hükmeni saymaz). */
export const FORFEIT_RIGHTS_PER_HALF = 3;
/** Hükmen maçta galip sayılan tarafın skoru (kaybeden 0). */
export const FORFEIT_SCORE = 3;
export const POSTPONE_RIGHTS_PER_HALF = 3;

export function validateLeagueName(raw: string): Validation<string> {
  // Kontrol karakterlerini sil, boşlukları sadeleştir.
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  if (name.length < LEAGUE_NAME_MIN) return { ok: false, error: `Lig adı en az ${LEAGUE_NAME_MIN} karakter olmalı.` };
  if (name.length > LEAGUE_NAME_MAX) return { ok: false, error: `Lig adı en fazla ${LEAGUE_NAME_MAX} karakter olabilir.` };
  if (name.includes("@") || name.includes("#")) return { ok: false, error: "Lig adı '@' veya '#' içeremez." };
  return { ok: true, value: name };
}

export function validateTeamCount(raw: string): Validation<number> {
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(n) || String(n) !== raw.trim()) return { ok: false, error: "Takım sayısı tam sayı olmalı (örn. 8)." };
  if (n < LEAGUE_TEAMS_MIN || n > LEAGUE_TEAMS_MAX) {
    return { ok: false, error: `Takım sayısı ${LEAGUE_TEAMS_MIN}-${LEAGUE_TEAMS_MAX} arasında olmalı.` };
  }
  return { ok: true, value: n };
}

/** Seçilen takımlar (ID'ler) tekilleştirilir ve sayı, belirtilen takım sayısıyla eşleşmeli. */
export function validateTeamSelection(teamCount: number, rawIds: readonly string[]): Validation<number[]> {
  const ids = [...new Set(rawIds.map((v) => Number.parseInt(v, 10)).filter((n) => Number.isInteger(n)))];
  if (ids.length !== teamCount) {
    return { ok: false, error: `Takım sayısı ${teamCount} girildi ama ${ids.length} takım seçildi. Sayı ile seçim eşleşmeli.` };
  }
  return { ok: true, value: ids };
}
