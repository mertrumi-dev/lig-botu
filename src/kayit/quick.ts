// Takım başvurusunda / transferde kaptanın yazdığı tek satırlık oyuncu bilgisi: "İsim #id [mevki]".
// Ayrı "lige kayıt" adımı kalktı (2026-10-07); oyuncu veritabanına bu satırla girer.

import { POSITIONS, POSITION_KEYS, type Position } from "./positions.ts";
import { validateGameId, validateGameName } from "./validation.ts";

export interface QuickIdentity {
  readonly gameName: string;
  readonly gameId: string;
  readonly position: Position | null;
}

export const QUICK_PLACEHOLDER = "Mert #c48f57 FW";
export const QUICK_HELP = "Oyun içi isim, # ile başlayan oyun ID'si ve isteğe bağlı mevki (GK/DEF/OS/FW). Örnek: Mert #c48f57 FW";

const POSITION_ALIASES: Record<string, Position> = {
  ...Object.fromEntries(POSITION_KEYS.map((p) => [POSITIONS[p].short.toLowerCase(), p])),
  kaleci: "gk",
  defans: "def",
  ortasaha: "os",
  forvet: "fw",
};

/** "Mert #c48f57 FW" → isim, normalize ID, mevki. ID '#' ile yazılmalı (ismin nerede bittiğini o belirler). */
export function parseQuickIdentity(raw: string): { ok: true; value: QuickIdentity } | { ok: false; error: string } {
  const text = raw.replace(/\s+/g, " ").trim();
  const hash = text.indexOf("#");
  if (hash < 0) return { ok: false, error: `ID '#' ile yazılmalı. Örnek: ${QUICK_PLACEHOLDER}` };
  const name = validateGameName(text.slice(0, hash));
  if (!name.ok) return name;
  const [idToken = "", ...rest] = text.slice(hash).split(" ");
  const id = validateGameId(idToken);
  if (!id.ok) return id;
  let position: Position | null = null;
  const posText = rest.join("").toLocaleLowerCase("tr-TR").replace(/ı/g, "i");
  if (posText) {
    position = POSITION_ALIASES[posText] ?? null;
    if (!position) return { ok: false, error: `Mevki anlaşılmadı: "${rest.join(" ")}". GK, DEF, OS ya da FW yaz (ya da boş bırak).` };
  }
  return { ok: true, value: { gameName: name.value, gameId: id.value, position } };
}
