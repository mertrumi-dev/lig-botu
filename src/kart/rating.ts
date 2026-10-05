// FIFA tarzı oyuncu kartı reytingleri (kullanıcı isteği 2026-10-05; yol haritası 2. madde). Saf formül: girdi oyuncunun BU SEZONKİ
// onaylı lig/kupa maçlarıdır; hiçbir şey saklanmaz, kart her açılışta yeniden hesaplanır (sezon ilerledikçe kendiliğinden güncellenir).
//
// Altı özellik (0-99):
//   GOL  maç başına gol                 0 → 35, 1,2+ → 99
//   AST  maç başına asist               0 → 35, 0,9+ → 99
//   SAV  takımın maç başına yediği gol  0 → 99, 3,8+ → 35   (hükmen ve bildirilmeyen maçlar sayılmaz)
//   FRM  maç başına puan (G 3, B 1)     0 → 35, 3 → 99      (hükmen sayılır, bildirilmeyen sayılmaz)
//   ETK  etki: (maçın adamı × 3 + haftanın takımı) / maç; 0 → 35, 1,4+ → 99
//   TEC  tecrübe: bu sezon oynanan maç  0 → 40, her maç +3, en fazla 99
// Az maçta tek iyi/kötü maç kartı uçurmasın diye GOL..ETK "başlangıç değerine" (50) doğru çekilir:
//   değer = 50 + (ham − 50) × maç / (maç + 3)   → 1 maçta etkinin %25'i, 9 maçta %75'i.
// Genel (GEN) = özelliklerin mevkiye göre ağırlıklı ortalaması (POSITION_WEIGHTS). Kart derecesi GEN'e göre (CARD_TIERS).

import type { Position } from "../kayit/positions.ts";

export type AttrKey = "gol" | "ast" | "sav" | "frm" | "etk" | "tec";

export const ATTR_KEYS: readonly AttrKey[] = ["gol", "ast", "sav", "frm", "etk", "tec"];

export const ATTR_LABELS: Record<AttrKey, string> = { gol: "GOL", ast: "AST", sav: "SAV", frm: "FRM", etk: "ETK", tec: "TEC" };

/** Kart açıklamasında (kural / yardım) kullanılan uzun adlar. */
export const ATTR_NAMES: Record<AttrKey, string> = { gol: "Gol", ast: "Asist", sav: "Savunma", frm: "Form", etk: "Etki", tec: "Tecrübe" };

export const START_VALUE = 50;
export const SHRINK_MATCHES = 3;

/** Mevkiye göre genel reyting ağırlıkları (toplam 1). Mevkisiz oyuncu "none". */
export const POSITION_WEIGHTS: Record<Position | "none", Readonly<Record<AttrKey, number>>> = {
  fw: { gol: 0.4, ast: 0.2, sav: 0.05, frm: 0.15, etk: 0.15, tec: 0.05 },
  os: { gol: 0.25, ast: 0.35, sav: 0.05, frm: 0.15, etk: 0.15, tec: 0.05 },
  def: { gol: 0.1, ast: 0.15, sav: 0.4, frm: 0.15, etk: 0.15, tec: 0.05 },
  gk: { gol: 0, ast: 0.05, sav: 0.55, frm: 0.15, etk: 0.15, tec: 0.1 },
  none: { gol: 0.2, ast: 0.2, sav: 0.2, frm: 0.15, etk: 0.15, tec: 0.1 },
};

export type CardTier = "bronz" | "gumus" | "altin" | "elit";

/** Derece eşikleri (GEN, alt sınır dahil); büyükten küçüğe. */
export const CARD_TIERS: ReadonlyArray<{ readonly tier: CardTier; readonly min: number; readonly label: string }> = [
  { tier: "elit", min: 85, label: "Elit" },
  { tier: "altin", min: 75, label: "Altın" },
  { tier: "gumus", min: 60, label: "Gümüş" },
  { tier: "bronz", min: 0, label: "Bronz" },
];

export interface CardInput {
  readonly position: Position | null;
  /** Bu sezon oyuncu kadrodayken takımının sonuçlanmış maçları (hükmen dahil, bildirilmeyen dahil) */
  readonly matches: number;
  /** İstatistiğin anlamlı olduğu maçlar: oynanmış ve bildirilmiş (hükmen / bildirilmeyen hariç) */
  readonly playedMatches: number;
  readonly goals: number;
  readonly assists: number;
  /** Oynanmış maçlarda takımın yediği toplam gol */
  readonly conceded: number;
  /** Puan getiren maçlar (hükmen dahil, bildirilmeyen hariç) */
  readonly pointMatches: number;
  readonly won: number;
  readonly drawn: number;
  readonly potw: number;
  readonly totw: number;
}

export interface CardRating {
  readonly overall: number;
  readonly attrs: Readonly<Record<AttrKey, number>>;
  readonly tier: CardTier;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const scale = (v: number, atZero: number, perUnit: number) => clamp(atZero + perUnit * v, 35, 99);
const shrink = (raw: number, n: number) => START_VALUE + ((raw - START_VALUE) * n) / (n + SHRINK_MATCHES);

/** Ham değerler (çekme uygulanmadan); maç yoksa başlangıç değeri. */
function rawAttrs(i: CardInput): Record<Exclude<AttrKey, "tec">, number> {
  const per = (v: number, n: number) => (n > 0 ? v / n : 0);
  return {
    gol: i.playedMatches > 0 ? scale(per(i.goals, i.playedMatches), 35, 64 / 1.2) : START_VALUE,
    ast: i.playedMatches > 0 ? scale(per(i.assists, i.playedMatches), 35, 64 / 0.9) : START_VALUE,
    sav: i.playedMatches > 0 ? scale(per(i.conceded, i.playedMatches), 99, -64 / 3.8) : START_VALUE,
    frm: i.pointMatches > 0 ? scale(per(i.won * 3 + i.drawn, i.pointMatches), 35, 64 / 3) : START_VALUE,
    etk: i.matches > 0 ? scale(per(i.potw * 3 + i.totw, i.matches), 35, 64 / 1.4) : START_VALUE,
  };
}

export function tierOf(overall: number): CardTier {
  return CARD_TIERS.find((t) => overall >= t.min)!.tier;
}

export function tierLabel(tier: CardTier): string {
  return CARD_TIERS.find((t) => t.tier === tier)!.label;
}

/** Kart reytingi: altı özellik + mevkiye göre genel + derece. Tüm sayılar tam sayı. */
export function computeCard(i: CardInput): CardRating {
  const raw = rawAttrs(i);
  const attrs: Record<AttrKey, number> = {
    gol: Math.round(shrink(raw.gol, i.playedMatches)),
    ast: Math.round(shrink(raw.ast, i.playedMatches)),
    sav: Math.round(shrink(raw.sav, i.playedMatches)),
    frm: Math.round(shrink(raw.frm, i.pointMatches)),
    etk: Math.round(shrink(raw.etk, i.matches)),
    tec: Math.round(clamp(40 + 3 * i.matches, 40, 99)),
  };
  const w = POSITION_WEIGHTS[i.position ?? "none"];
  const overall = Math.round(clamp(ATTR_KEYS.reduce((s, k) => s + attrs[k] * w[k], 0), 1, 99));
  return { overall, attrs, tier: tierOf(overall) };
}

/** Kısa açıklama metni (komut açıklaması / kural satırı). */
export const CARD_RULE =
  "Kart bu sezonun onaylı maçlarından hesaplanır: GOL (maç başına gol), AST (maç başına asist), SAV (takımın maç başına yediği gol), " +
  "FRM (maç başına puan), ETK (maçın adamı ve haftanın takımı), TEC (oynanan maç). Az maçta değerler 50'ye yakın kalır; " +
  "genel reyting mevkiye göre ağırlıklıdır. Derece: Bronz < 60, Gümüş 60-74, Altın 75-84, Elit 85+.";
