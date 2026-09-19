// Oyuncu mevkileri (Mamoball 4v4): kaleci, defans, orta saha, forvet. Kayıtta seçilir; haftanın takımı buna göre kurulur.

export type Position = "gk" | "def" | "os" | "fw";

export const POSITION_KEYS: readonly Position[] = ["gk", "def", "os", "fw"];

export const POSITIONS: Record<Position, { readonly short: string; readonly label: string }> = {
  gk: { short: "GK", label: "Kaleci" },
  def: { short: "DEF", label: "Defans" },
  os: { short: "OS", label: "Orta saha" },
  fw: { short: "FW", label: "Forvet" },
};

export function parsePosition(raw: string | undefined | null): Position | null {
  const v = (raw ?? "").trim().toLowerCase();
  return (POSITION_KEYS as readonly string[]).includes(v) ? (v as Position) : null;
}

/** "GK · Kaleci" gibi gösterim; mevki yoksa "—". */
export function positionLabel(position: Position | null): string {
  return position ? `${POSITIONS[position].short} · ${POSITIONS[position].label}` : "—";
}
