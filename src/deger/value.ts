// Piyasa değeri (Transfermarkt usulü, kullanıcı isteği 2026-09-20): her oyuncuya SEZONLUK, istatistik bazlı bir değer biçilir
// (milyon €). Saf formül; girdi o sezonun onaylı istatistikleri ve ödülleridir. Değer sezon içinde düşmez, her katkıyla artar:
//   taban 1,00 M € + maç başına 0,10 + galibiyet 0,15 / beraberlik 0,05 + mevkiye göre gol / asist / CS ağırlıkları
//   + maçın adamı 0,50 + haftanın takımı 0,25 + sezon sonu (arşiv) şampiyonluk 1,00 ve gol/asist/CS krallığı 1,00.
// Sonuç 0,05 M €'ya yuvarlanır; gösterim "12,50 M €".

import type { Position } from "../kayit/positions.ts";

export const BASE_VALUE = 1.0;

export const VALUE_WEIGHTS = {
  match: 0.1,
  win: 0.15,
  draw: 0.05,
  potw: 0.5,
  totw: 0.25,
  champion: 1.0,
  leader: 1.0,
} as const;

/** Mevkiye göre gol / asist / CS ağırlıkları (M €). Mevkisi kayıtlı olmayan oyuncu "genel" ağırlıkları alır. */
export const POSITION_WEIGHTS: Record<Position | "none", { readonly goal: number; readonly assist: number; readonly cs: number }> = {
  fw: { goal: 0.5, assist: 0.3, cs: 0.1 },
  os: { goal: 0.4, assist: 0.4, cs: 0.1 },
  def: { goal: 0.4, assist: 0.3, cs: 0.3 },
  gk: { goal: 0.5, assist: 0.4, cs: 0.6 },
  none: { goal: 0.4, assist: 0.3, cs: 0.3 },
};

export interface ValueInput {
  readonly position: Position | null;
  readonly matches: number;
  readonly won: number;
  readonly drawn: number;
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
  readonly potw: number;
  readonly totw: number;
  /** Sezon sonu ödülleri (arşivden): şampiyonluk ve krallık sayısı */
  readonly champion?: number;
  readonly leader?: number;
}

export interface ValueBreakdownLine {
  readonly label: string;
  readonly amount: number;
}

function round05(v: number): number {
  return Math.round(v * 20) / 20;
}

/** Kalem kalem hesap (açıklama için). */
export function valueBreakdown(i: ValueInput): ValueBreakdownLine[] {
  const w = POSITION_WEIGHTS[i.position ?? "none"];
  const lines: ValueBreakdownLine[] = [{ label: "Taban", amount: BASE_VALUE }];
  const add = (label: string, count: number, unit: number) => {
    if (count > 0) lines.push({ label: `${label} (${count} × ${unit.toFixed(2)})`, amount: count * unit });
  };
  add("Maç", i.matches, VALUE_WEIGHTS.match);
  add("Galibiyet", i.won, VALUE_WEIGHTS.win);
  add("Beraberlik", i.drawn, VALUE_WEIGHTS.draw);
  add("Gol", i.goals, w.goal);
  add("Asist", i.assists, w.assist);
  add("CS", i.cleanSheets, w.cs);
  add("Maçın adamı", i.potw, VALUE_WEIGHTS.potw);
  add("Haftanın takımı", i.totw, VALUE_WEIGHTS.totw);
  add("Şampiyonluk", i.champion ?? 0, VALUE_WEIGHTS.champion);
  add("Krallık", i.leader ?? 0, VALUE_WEIGHTS.leader);
  return lines;
}

/** Sezonluk piyasa değeri (M €), 0,05'e yuvarlı. */
export function computeValue(i: ValueInput): number {
  return round05(valueBreakdown(i).reduce((s, l) => s + l.amount, 0));
}

/** "12,50 M €" (Türkçe ondalık virgülü). */
export function formatValue(v: number): string {
  return `${v.toFixed(2).replace(".", ",")} M €`;
}

/** Kural kartı / açıklama metni. */
export const VALUE_RULE =
  `Taban ${formatValue(BASE_VALUE)}; maç +${VALUE_WEIGHTS.match.toFixed(2)}, galibiyet +${VALUE_WEIGHTS.win.toFixed(2)}, beraberlik +${VALUE_WEIGHTS.draw.toFixed(2)}; ` +
  `gol/asist/CS mevkiye göre (FW ${POSITION_WEIGHTS.fw.goal}/${POSITION_WEIGHTS.fw.assist}/${POSITION_WEIGHTS.fw.cs}, OS ${POSITION_WEIGHTS.os.goal}/${POSITION_WEIGHTS.os.assist}/${POSITION_WEIGHTS.os.cs}, ` +
  `DEF ${POSITION_WEIGHTS.def.goal}/${POSITION_WEIGHTS.def.assist}/${POSITION_WEIGHTS.def.cs}, GK ${POSITION_WEIGHTS.gk.goal}/${POSITION_WEIGHTS.gk.assist}/${POSITION_WEIGHTS.gk.cs}); ` +
  `maçın adamı +${VALUE_WEIGHTS.potw.toFixed(2)}, haftanın takımı +${VALUE_WEIGHTS.totw.toFixed(2)}; sezon sonu şampiyonluk ve krallık +${VALUE_WEIGHTS.champion.toFixed(2)}. Değer sezonluktur; yalnızca onaylı sonuçlar sayılır.`;
