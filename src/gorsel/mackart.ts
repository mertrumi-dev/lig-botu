// Tek maçlık kanal görseli (kullanıcı isteği 2026-09-26: "tıklananlar hariç bot yazı atmasın, her şey görsel"): maç sonucu ve saat
// ayarlama konusundaki mesajlar (açılış, teklif, kabul, erteleme, hükmen, rakip gelmedi, kapanış) aynı iskeleti kullanır:
//   başlık + lig · hafta etiketi → iki takım logosu ve adı, ortada büyük panel (skor / saat / ERTELENDİ) → gövde.
// Gövde üç şekilden biri: oyuncu istatistik tabloları (maç sonucu), tek satırlık durum şeridi (hükmen, sonuç bildirilmedi) ya da
// madde listesi (saat ayarlama bilgileri). Yükseklik içeriğe göre önceden hesaplanır. Dosya yolları çağırandan gelir. Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { TONE, bullets, bulletsH, sectionTitle, type CardTeam, type Tone } from "./duyuru.ts";
import { C, background, chamfer, ensureFonts, footer, header, panel, slant, teamLogo, text, upper } from "./tyl.ts";

const W = 1200;
const VS_TOP = 350;
const VS_H = 400;
const ROW_H = 56;

export interface StatLine {
  readonly name: string;
  readonly goals: number;
  readonly assists: number;
  readonly cs: number;
}

export interface MatchCardInput {
  /** Gümüş başlık: "MAÇ SONUCU", "SAAT TEKLİFİ" … */
  readonly title: string;
  /** "1. LİG · 3. HAFTA" gibi etiket */
  readonly chip: string;
  readonly leagueName: string;
  readonly seasonNumber: number | null;
  readonly home: CardTeam;
  readonly away: CardTeam;
  /** Ortadaki panel: üstte küçük başlık, ortada büyük yazı, altta küçük açıklama. */
  readonly center: { readonly kicker: string; readonly big: string; readonly small?: string; readonly tone: Tone | "hot" };
  /** Vurgulanan takım (kazanan / teklif veren); diğeri sönük çerçeve. */
  readonly highlight?: "home" | "away" | null;
  /** Paneller arasındaki alt satır (ör. "Kartal Spor tarafından"). */
  readonly caption?: string;
  /** Gövde: istatistik tabloları */
  readonly stats?: { readonly home: readonly StatLine[]; readonly away: readonly StatLine[] };
  /** Gövde: tek satır durum şeridi ("HÜKMEN", "SONUÇ BİLDİRİLMEDİ") */
  readonly note?: string;
  /** Gövde: başlıklı madde listesi */
  readonly lines?: { readonly title: string; readonly items: readonly string[] };
}

function toneColor(t: Tone | "hot"): string {
  return t === "hot" ? C.red : TONE[t];
}

async function teamBlock(ctx: SKRSContext2D, cx: number, team: CardTeam, strong: boolean): Promise<void> {
  const box = 250;
  const x = cx - box / 2;
  const y = VS_TOP + 10;
  chamfer(ctx, x, y, box, box, 26);
  panel(ctx, y, box, { stroke: strong ? C.red : C.line, lineWidth: strong ? 4 : 2 });
  await teamLogo(ctx, team, x + 18, y + 18, box - 36, box - 36);
  text(ctx, upper(team.name), cx, y + box + 52, { max: 380, weight: 900, px: 50, min: 26, color: strong ? C.white : C.silver, align: "center" });
}

function centerPanel(ctx: SKRSContext2D, c: MatchCardInput["center"], caption: string | undefined): void {
  const w = 320;
  const h = 230;
  const x = W / 2 - w / 2;
  const y = VS_TOP + 20;
  const color = toneColor(c.tone);
  chamfer(ctx, x, y, w, h, 28);
  panel(ctx, y, h, { hot: c.tone === "hot", stroke: color, lineWidth: 4 });
  text(ctx, upper(c.kicker), W / 2, y + 42, { max: w - 40, weight: 700, px: 30, color: C.silver, align: "center" });
  ctx.save();
  if (c.tone === "hot") {
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 30;
  }
  text(ctx, c.big, W / 2, y + 122, { max: w - 30, weight: 900, px: 110, min: 44, color: C.white, align: "center" });
  ctx.restore();
  if (c.small) text(ctx, upper(c.small), W / 2, y + 196, { max: w - 40, weight: 600, px: 22, color: C.muted, align: "center" });
  if (caption) text(ctx, caption, W / 2, y + h + 34, { max: 520, weight: 600, px: 24, color: C.silver, align: "center" });
  slant(ctx, W / 2 - 50, y - 26, 100, 44, 12);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, "VS", W / 2, y - 3, { max: 80, weight: 900, px: 32, color: C.white, align: "center" });
}

/** Takımın istatistik tablosu: başlık şeridi (ad + G / A / CS), oyuncu satırları; sıfırlar "–". */
function statPanel(ctx: SKRSContext2D, x: number, y: number, w: number, rows: number, name: string, lines: readonly StatLine[]): void {
  const h = 70 + rows * ROW_H + 16;
  chamfer(ctx, x, y, w, h, 22, "diag");
  panel(ctx, y, h, { stroke: C.line, lineWidth: 2 });
  slant(ctx, x + 20, y + 16, w - 40, 44, 12);
  ctx.fillStyle = C.red;
  ctx.fill();
  const cols = [x + w - 190, x + w - 125, x + w - 60];
  text(ctx, upper(name), x + 40, y + 39, { max: w - 260, weight: 700, px: 24, color: C.white });
  for (const [i, label] of ["G", "A", "CS"].entries()) text(ctx, label, cols[i]!, y + 39, { max: 60, weight: 900, px: 24, color: C.white, align: "center" });
  if (lines.length === 0) {
    text(ctx, "İstatistik girilmedi", x + w / 2, y + 70 + ROW_H / 2, { max: w - 60, weight: 600, px: 24, color: C.muted, align: "center" });
    return;
  }
  for (const [i, l] of lines.entries()) {
    const cy = y + 70 + i * ROW_H + ROW_H / 2;
    if (i > 0) {
      ctx.fillStyle = C.line;
      ctx.fillRect(x + 24, cy - ROW_H / 2, w - 48, 1);
    }
    text(ctx, l.name, x + 40, cy + 1, { max: w - 280, weight: 600, px: 28, min: 18, color: C.white });
    for (const [j, v] of [l.goals, l.assists, l.cs].entries()) {
      text(ctx, v > 0 ? String(v) : "–", cols[j]!, cy + 1, { max: 60, weight: v > 0 ? 900 : 600, px: v > 0 ? 30 : 24, color: v > 0 ? C.white : C.muted, align: "center" });
    }
  }
}

function noteBar(ctx: SKRSContext2D, y: number, note: string, tone: Tone | "hot"): void {
  const h = 110;
  chamfer(ctx, 50, y, W - 100, h, 24, "diag");
  panel(ctx, y, h, { stroke: toneColor(tone), lineWidth: 4 });
  text(ctx, upper(note), W / 2, y + h / 2 + 2, { max: W - 200, weight: 900, px: 56, min: 28, color: C.white, align: "center" });
}

export async function renderMatchCardImage(input: MatchCardInput): Promise<Buffer> {
  ensureFonts();
  const bodyTop = VS_TOP + VS_H + 40;
  const statRows = input.stats ? Math.max(1, input.stats.home.length, input.stats.away.length) : 0;
  let bodyH = 0;
  if (input.stats) bodyH += 70 + statRows * ROW_H + 16 + 30;
  if (input.note) bodyH += 110 + 30;
  if (input.lines && input.lines.items.length > 0) bodyH += 64 + bulletsH(input.lines.items.length) + 30;
  const H = bodyTop + bodyH + 140;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: VS_TOP + VS_H / 2, h: 520 } });
  await header(ctx, W, { kicker: "TYL", title: upper(input.title), chip: upper(input.chip) });

  const hl = input.highlight ?? null;
  await teamBlock(ctx, 230, input.home, hl !== "away");
  await teamBlock(ctx, W - 230, input.away, hl !== "home");
  centerPanel(ctx, input.center, input.caption);

  let y = bodyTop;
  if (input.note) {
    noteBar(ctx, y, input.note, input.center.tone);
    y += 110 + 30;
  }
  if (input.stats) {
    const colW = (W - 100 - 30) / 2;
    statPanel(ctx, 50, y, colW, statRows, input.home.name, input.stats.home);
    statPanel(ctx, 50 + colW + 30, y, colW, statRows, input.away.name, input.stats.away);
    y += 70 + statRows * ROW_H + 16 + 30;
  }
  if (input.lines && input.lines.items.length > 0) {
    y = sectionTitle(ctx, y, input.lines.title);
    bullets(ctx, y, input.lines.items);
  }
  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
