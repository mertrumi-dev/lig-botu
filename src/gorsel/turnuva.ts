// 1v1 turnuva görselleri (kullanıcı isteği 2026-10-11: "şablonlar tutarsız, tek tek yazan büyük tablo kötü").
//   Hepsi aynı maç kutusunu kullanır (iki satır: oyuncu + skor; galip kırmızı, bay/hükmen notu altta):
//   Eleme ağacı: simetrik, sol yarı soldan, sağ yarı sağdan ortadaki finale akar. Kutuların yeri gerçek eşleşmelerden
//     (her maçın "kaynak" maçları) hesaplanır; tur başına tek bay olduğundan ağaç 2'nin kuvvetine tamamlanmaz.
//   Tur fikstürü: aynı kutular ızgarada (4 sütun), maç numarası etiketiyle.
//   Maç görseli (alt başlık): tek büyük kutu.
// Saf çizim: isimler ve kaynaklar çağırandan gelir (turnuva/flow.ts).

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { C, background, chamfer, ensureFonts, footer, header, panel, slant, text, upper } from "./tyl.ts";

const GOLD = "#f2c230";

export interface TourneyMatchView {
  /** null: henüz belli değil */
  readonly p1: string | null;
  readonly p2: string | null;
  readonly s1: number | null;
  readonly s2: number | null;
  readonly winner: 1 | 2 | null;
  /** p1 rakipsiz üst tura çıktı */
  readonly bye: boolean;
  /** Kutunun altındaki küçük not ("HÜKMEN", "ONAY BEKLİYOR"); boşsa yok */
  readonly note: string;
}

// ---------------------------------------------------------------- Ortak kutu

interface BoxSize {
  readonly w: number;
  readonly line: number;
  readonly px: number;
}

const boxH = (s: BoxSize, withNote: boolean) => s.line * 2 + 12 + (withNote ? Math.round(s.px * 0.75) : 0);

/** Maç kutusu: üstte p1, altta p2; skor sağda; galip satırı kalın + kırmızı skor, yenilen soluk. */
function matchBox(ctx: SKRSContext2D, x: number, y: number, s: BoxSize, m: TourneyMatchView, o: { final?: boolean; withNote?: boolean } = {}): void {
  const h = boxH(s, o.withNote ?? false);
  chamfer(ctx, x, y, s.w, h, Math.round(s.line * 0.35), "diag");
  panel(ctx, y, h, o.final ? { hot: true, stroke: GOLD, lineWidth: 3 } : { stroke: m.winner !== null ? C.red : C.line, lineWidth: 2 });
  const rows: Array<[string | null, number | null, boolean, boolean]> = [
    [m.p1, m.s1, m.winner === 1, false],
    [m.bye ? "BAY" : m.p2, m.bye ? null : m.s2, m.winner === 2, m.bye],
  ];
  const scoreW = Math.round(s.line * 1.15);
  for (const [i, [name, score, won, isBye]] of rows.entries()) {
    const ly = y + 6 + i * s.line;
    const cy = ly + s.line / 2;
    if (i === 1) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 10, ly);
      ctx.lineTo(x + s.w - 10, ly);
      ctx.stroke();
    }
    const lost = m.winner !== null && !won;
    const color = name === null || isBye ? C.muted : lost ? C.muted : C.white;
    text(ctx, name === null ? "—" : upper(name), x + 14, cy + 1, { max: s.w - scoreW - 30, weight: won ? 900 : 700, px: s.px, min: Math.round(s.px * 0.6), color });
    if (score !== null) {
      slant(ctx, x + s.w - scoreW - 8, ly + 5, scoreW, s.line - 10, 7);
      ctx.fillStyle = won ? C.red : "#2a2a2e";
      ctx.fill();
      text(ctx, String(score), x + s.w - scoreW / 2 - 8, cy + 1, { max: scoreW - 12, weight: 900, px: s.px, color: C.white, align: "center" });
    }
  }
  if (o.withNote && m.note) text(ctx, upper(m.note), x + s.w / 2, y + h - Math.round(s.px * 0.55), { max: s.w - 24, weight: 600, px: Math.round(s.px * 0.62), min: 10, color: C.muted, align: "center" });
}

function roundChip(ctx: SKRSContext2D, x: number, y: number, w: number, label: string, gold: boolean): void {
  slant(ctx, x, y, w, 40, 10);
  ctx.fillStyle = gold ? GOLD : C.red;
  ctx.fill();
  text(ctx, upper(label), x + w / 2, y + 21, { max: w - 24, weight: 900, px: 24, min: 14, color: gold ? "#1a1406" : C.white, align: "center" });
}

// ---------------------------------------------------------------- Eleme ağacı

export interface BracketMatch extends TourneyMatchView {
  /** Bir önceki turdaki kaynak maçların sırası (0'dan); 1. turda boş */
  readonly sources: readonly number[];
}

export interface TourneyBracketInput {
  readonly title: string;
  readonly seasonNumber: number | null;
  readonly chip: string;
  readonly note: string;
  /** 1. turdan finale; son turda tek maç */
  readonly rounds: ReadonlyArray<{ readonly label: string; readonly matches: readonly BracketMatch[] }>;
  /** Bittiyse şampiyonun adı (finalin üstünde) */
  readonly champion?: string | null;
}

const BK: BoxSize = { w: 240, line: 34, px: 23 };
const BK_GAP = { col: 36, row: 12 } as const;

/** Her maçın yarısı (sol 0 / sağ 1): finalin iki kaynağından geriye doğru yayılır. Final -1. (saf) */
export function bracketSides(rounds: TourneyBracketInput["rounds"]): number[][] {
  const sides = rounds.map((r) => r.matches.map(() => 0));
  const T = rounds.length;
  if (T === 0) return sides;
  sides[T - 1] = rounds[T - 1]!.matches.map(() => -1);
  const fin = rounds[T - 1]!.matches[0];
  if (T >= 2 && fin) {
    fin.sources.forEach((src, k) => {
      if (sides[T - 2]![src] !== undefined) sides[T - 2]![src] = k === 0 ? 0 : 1;
    });
    for (let r = T - 2; r >= 1; r--) {
      rounds[r]!.matches.forEach((m, i) => {
        for (const src of m.sources) if (sides[r - 1]![src] !== undefined) sides[r - 1]![src] = sides[r]![i]!;
      });
    }
  }
  return sides;
}

export async function renderTournamentBracket(input: TourneyBracketInput): Promise<Buffer> {
  ensureFonts();
  const T = Math.max(1, input.rounds.length);
  const sides = bracketSides(input.rounds);
  const h = boxH(BK, false);
  const slotH = h + BK_GAP.row;
  const firstCount = (side: number) => (input.rounds[0]?.matches ?? []).filter((_, i) => sides[0]![i] === side).length;
  const perSide = Math.max(1, firstCount(0), firstCount(1), T === 1 ? 1 : 0);
  const cols = T === 1 ? 1 : 2 * (T - 1) + 1;
  const W = Math.max(1400, 80 + cols * BK.w + (cols - 1) * BK_GAP.col);
  const top = 340;
  const bodyTop = top + 70;
  const bodyH = perSide * slotH;
  const H = bodyTop + bodyH + 200;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: upper(input.title), chip: upper(input.chip) });

  const gridW = cols * BK.w + (cols - 1) * BK_GAP.col;
  const x0 = (W - gridW) / 2;
  const colX = (c: number) => x0 + c * (BK.w + BK_GAP.col);
  /** Turun ve yarının sütunu: sol yarı 0..T-2, final T-1, sağ yarı aynalı. */
  const colOf = (r: number, side: number) => (side === -1 || T === 1 ? T - 1 : side === 0 ? r : 2 * (T - 1) - r);

  // tur etiketleri
  for (let r = 0; r < T; r++) {
    const label = input.rounds[r]?.label ?? "";
    if (r === T - 1) roundChip(ctx, colX(colOf(r, -1)), top, BK.w, label, true);
    else for (const side of [0, 1]) roundChip(ctx, colX(colOf(r, side)), top, BK.w, label, false);
  }

  // dikey merkezler: 1. turda her yarıda eşit aralık, sonra kaynakların ortası
  const centers: number[][] = input.rounds.map((rd) => rd.matches.map(() => bodyTop + bodyH / 2));
  for (const side of [0, 1]) {
    const idx = (input.rounds[0]?.matches ?? []).map((_, i) => i).filter((i) => sides[0]![i] === side || (T === 1 && side === 0));
    const offset = (perSide - idx.length) * slotH / 2;
    idx.forEach((i, k) => (centers[0]![i] = bodyTop + offset + k * slotH + slotH / 2));
  }
  for (let r = 1; r < T; r++) {
    input.rounds[r]!.matches.forEach((m, i) => {
      const ys = m.sources.map((s) => centers[r - 1]![s]).filter((v): v is number => v !== undefined);
      if (ys.length > 0) centers[r]![i] = ys.reduce((a, b) => a + b, 0) / ys.length;
    });
  }

  // bağlantı çizgileri
  ctx.strokeStyle = C.redDark;
  ctx.lineWidth = 3;
  for (let r = 1; r < T; r++) {
    input.rounds[r]!.matches.forEach((m, i) => {
      const side = sides[r]![i]!;
      const cy = centers[r]![i]!;
      for (const s of m.sources) {
        const sy = centers[r - 1]![s];
        const sSide = sides[r - 1]![s]!;
        if (sy === undefined) continue;
        const toRight = sSide === 0; // kaynak solda → çizgi sağa akar
        const sx = toRight ? colX(colOf(r - 1, sSide)) + BK.w : colX(colOf(r - 1, sSide));
        const tx = side === -1 ? (toRight ? colX(colOf(r, -1)) : colX(colOf(r, -1)) + BK.w) : toRight ? colX(colOf(r, side)) : colX(colOf(r, side)) + BK.w;
        const xm = (sx + tx) / 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(xm, sy);
        ctx.lineTo(xm, cy);
        ctx.lineTo(tx, cy);
        ctx.stroke();
      }
    });
  }

  // kutular
  for (let r = 0; r < T; r++) {
    input.rounds[r]!.matches.forEach((m, i) => {
      const side = T === 1 ? -1 : sides[r]![i]!;
      matchBox(ctx, colX(colOf(r, side)), centers[r]![i]! - h / 2, BK, m, { final: r === T - 1 });
    });
  }
  if (input.champion) {
    const fx = colX(colOf(T - 1, -1));
    const fy = centers[T - 1]![0] ?? bodyTop;
    text(ctx, `🏆 ${upper(input.champion)}`, fx + BK.w / 2, fy - h / 2 - 26, { max: BK.w + 2 * BK_GAP.col, weight: 900, px: 26, min: 14, color: GOLD, align: "center" });
  }

  footer(ctx, W, H, input.note, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Tur fikstürü

export interface TourneyFixtureInput {
  readonly title: string;
  readonly seasonNumber: number | null;
  readonly chip: string;
  readonly note: string;
  readonly matches: ReadonlyArray<TourneyMatchView & { readonly no: number }>;
}

const FX: BoxSize = { w: 360, line: 38, px: 24 };
const FX_TAG = 54;
const FX_GAP = { col: 26, row: 16 } as const;

export async function renderTournamentFixture(input: TourneyFixtureInput): Promise<Buffer> {
  ensureFonts();
  const n = Math.max(1, input.matches.length);
  const cols = Math.min(4, n);
  const rows = Math.ceil(n / cols);
  const cellW = FX_TAG + FX.w;
  const h = boxH(FX, true);
  const gridW = cols * cellW + (cols - 1) * FX_GAP.col;
  const W = Math.max(1200, gridW + 80);
  const top = 330;
  const H = top + rows * (h + FX_GAP.row) - FX_GAP.row + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: upper(input.title), chip: upper(input.chip) });

  const x0 = (W - gridW) / 2;
  input.matches.forEach((m, i) => {
    const x = x0 + (i % cols) * (cellW + FX_GAP.col);
    const y = top + Math.floor(i / cols) * (h + FX_GAP.row);
    slant(ctx, x, y, FX_TAG + 10, h, 10);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, String(m.no), x + (FX_TAG + 4) / 2, y + h / 2 - 8, { max: FX_TAG - 12, weight: 900, px: 30, min: 16, color: C.white, align: "center" });
    text(ctx, "MAÇ", x + (FX_TAG + 4) / 2, y + h / 2 + 20, { max: FX_TAG - 12, weight: 600, px: 14, color: "#ffd9db", align: "center" });
    matchBox(ctx, x + FX_TAG, y, FX, m, { withNote: true });
  });
  if (input.matches.length === 0) text(ctx, "Maç yok", W / 2, top + h / 2, { max: W - 100, weight: 600, px: 40, color: C.muted, align: "center" });

  footer(ctx, W, H, input.note, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
