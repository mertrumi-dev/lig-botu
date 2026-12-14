import type { Position } from "../kayit/positions.ts";

export type AttrKey = "gol" | "ast" | "sav" | "frm" | "etk" | "tec";

export const ATTR_KEYS: readonly AttrKey[] = ["gol", "ast", "sav", "frm", "etk", "tec"];

export const ATTR_LABELS: Record<AttrKey, string> = { gol: "GOL", ast: "AST", sav: "SAV", frm: "FRM", etk: "ETK", tec: "TEC" };

export const ATTR_NAMES: Record<AttrKey, string> = { gol: "Gol", ast: "Asist", sav: "Savunma", frm: "Form", etk: "Etki", tec: "Tecrübe" };

export const START_VALUE = 50;
export const SHRINK_MATCHES = 3;

export const POSITION_WEIGHTS: Record<Position | "none", Readonly<Record<AttrKey, number>>> = {
  fw: { gol: 0.4, ast: 0.2, sav: 0.05, frm: 0.15, etk: 0.15, tec: 0.05 },
  os: { gol: 0.25, ast: 0.35, sav: 0.05, frm: 0.15, etk: 0.15, tec: 0.05 },
  def: { gol: 0.1, ast: 0.15, sav: 0.4, frm: 0.15, etk: 0.15, tec: 0.05 },
  gk: { gol: 0, ast: 0.05, sav: 0.55, frm: 0.15, etk: 0.15, tec: 0.1 },
  none: { gol: 0.2, ast: 0.2, sav: 0.2, frm: 0.15, etk: 0.15, tec: 0.1 },
};

export type CardTier = "bronz" | "gumus" | "altin" | "elit";

export const CARD_TIERS: ReadonlyArray<{ readonly tier: CardTier;
readonly min: number;
readonly label: string }> = [
  { tier: "elit", min: 85, label: "Elit" },
  { tier: "altin", min: 75, label: "Altın" },
  { tier: "gumus", min: 60, label: "Gümüş" },
  { tier: "bronz", min: 0, label: "Bronz" },
];

export interface CardInput {
  readonly position: Position | null;

  readonly matches: number;

  readonly playedMatches: number;
  readonly goals: number;
  readonly assists: number;

  readonly conceded: number;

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

export const CARD_RULE =
  "Kart bu sezonun onaylı maçlarından hesaplanır: GOL (maç başına gol), AST (maç başına asist), SAV (takımın maç başına yediği gol), " +
  "FRM (maç başına puan), ETK (maçın adamı ve haftanın takımı), TEC (oynanan maç). Az maçta değerler 50'ye yakın kalır; " +
  "genel reyting mevkiye göre ağırlıklıdır. Derece: Bronz < 60, Gümüş 60-74, Altın 75-84, Elit 85+.";

