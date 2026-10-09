// Kupa görselleri (UCL / UEL / UKL; kullanıcı isteği 2026-10-03). TYL görsel diliyle koddan çizilir:
//   Gruplar: tüm grupların puan tablosu tek görselde (elemeye çıkan sıralar kırmızı, en iyi sıradakiler yarışı gümüş çerçeve).
//   Fikstür: bir grup maç günü ya da bir eleme turunun maçları (oynananlarda skor).
//   Eleme ağacı: ilk eleme turundan finale sütunlar; toplam skor, ayak skorları (berabere kalıp yetkilinin seçtiği eşleşmede "YETKİLİ KARARI"); henüz belli olmayanlar boş.
//   Şampiyon: büyük logo, final skoru, finale giden yol, kadro.
// Maç sonucu ayrıca gorsel/mackart.ts ile çizilir. Dosya yolları çağırandan gelir; veritabanı bilgisi burada yok. Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { sectionTitle } from "./duyuru.ts";
import { C, avatar, background, chamfer, ensureFonts, footer, header, hexCell, panel, shield, slant, teamLogo, text, upper } from "./tyl.ts";

export interface KupaTeam {
  readonly name: string;
  readonly logoPath: string | null;
}

const GOLD = "#f2c230";

// ---------------------------------------------------------------- Gruplar

export interface GroupTableRow {
  readonly team: KupaTeam;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalDiff: number;
  readonly points: number;
}

export interface GroupsImageInput {
  readonly cupName: string;
  readonly seasonNumber: number;
  /** "GRUP AŞAMASI · 2. MAÇ GÜNÜ" gibi */
  readonly chip: string;
  readonly groups: ReadonlyArray<{ readonly letter: string; readonly rows: readonly GroupTableRow[] }>;
  /** Doğrudan çıkan sıra sayısı (ilk K) */
  readonly advance: number;
  /** En iyi (K+1).'lerden çıkan sayısı; 0 ise o sıra işaretlenmez */
  readonly bestExtra: number;
  /** Alt bant notu */
  readonly note: string;
}

const GT = { titleH: 50, headH: 40, rowH: 54, gap: 8, colGap: 30, blockGap: 36, rank: 44, cell: 46, cellGap: 4 } as const;
const GT_COLS = ["O", "G", "B", "M", "AV", "P"] as const;

function groupBlockH(rows: number): number {
  return GT.titleH + 12 + GT.headH + GT.gap + rows * (GT.rowH + GT.gap);
}

async function groupBlock(ctx: SKRSContext2D, x: number, y: number, w: number, letter: string, rows: readonly GroupTableRow[], advance: number, bestExtra: number): Promise<void> {
  slant(ctx, x, y, w * 0.55, GT.titleH, 14);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, `${letter} GRUBU`, x + 30, y + GT.titleH / 2 + 2, { max: w * 0.5 - 40, weight: 900, px: 32, color: C.white });
  ctx.fillStyle = C.redDark;
  ctx.fillRect(x + w * 0.55 + 10, y + GT.titleH / 2 - 2, w * 0.45 - 10, 4);

  const cellsW = GT_COLS.length * GT.cell + (GT_COLS.length - 1) * GT.cellGap;
  const cellsX = x + w - cellsW;
  const nameX = x + GT.rank + 8;
  const nameW = cellsX - 8 - nameX;
  const cellX = (i: number) => cellsX + i * (GT.cell + GT.cellGap);

  let top = y + GT.titleH + 12;
  text(ctx, "TAKIM", nameX + 16, top + GT.headH / 2, { max: nameW, weight: 700, px: 22, color: C.red });
  for (const [i, c] of GT_COLS.entries()) text(ctx, c, cellX(i) + GT.cell / 2, top + GT.headH / 2, { max: GT.cell - 6, weight: 700, px: 22, color: C.red, align: "center" });
  top += GT.headH + GT.gap;

  for (const [i, r] of rows.entries()) {
    const ry = top + i * (GT.rowH + GT.gap);
    const cy = ry + GT.rowH / 2;
    const place = i + 1;
    const qualifies = place <= advance;
    const extra = bestExtra > 0 && place === advance + 1;
    shield(ctx, x + 4, ry, GT.rank - 8, GT.rowH);
    ctx.fillStyle = qualifies ? C.red : "#2a2a2e";
    ctx.fill();
    text(ctx, String(place), x + GT.rank / 2, cy - 3, { max: GT.rank - 12, weight: 900, px: 28, color: C.white, align: "center" });
    hexCell(ctx, nameX, ry, nameW, GT.rowH);
    panel(ctx, ry, GT.rowH, qualifies ? { hot: true } : extra ? { stroke: C.silver, lineWidth: 2 } : { stroke: C.line, lineWidth: 2 });
    await teamLogo(ctx, r.team, nameX + 20, ry + 7, GT.rowH - 14, GT.rowH - 14);
    text(ctx, upper(r.team.name), nameX + 20 + GT.rowH, cy + 1, { max: nameW - GT.rowH - 40, weight: 700, px: 28, min: 16, color: C.white });
    const vals = [r.played, r.won, r.drawn, r.lost, r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff, r.points].map(String);
    for (const [c, v] of vals.entries()) {
      const isP = c === vals.length - 1;
      hexCell(ctx, cellX(c), ry + 4, GT.cell, GT.rowH - 8);
      ctx.fillStyle = isP ? (qualifies ? C.red : "#2a2a2e") : "#1b1b1e";
      ctx.fill();
      text(ctx, v, cellX(c) + GT.cell / 2, cy + 1, { max: GT.cell - 8, weight: isP ? 900 : 700, px: isP ? 28 : 24, min: 14, color: isP ? C.white : C.silver, align: "center" });
    }
  }
}

export async function renderCupGroupsImage(input: GroupsImageInput): Promise<Buffer> {
  ensureFonts();
  const cols = input.groups.length > 1 ? 2 : 1;
  const W = cols === 2 ? 1600 : 1200; // iki sütunda takım adları sığsın
  const maxRows = Math.max(1, ...input.groups.map((g) => g.rows.length));
  const blockH = groupBlockH(maxRows);
  const blockRows = Math.ceil(input.groups.length / cols);
  const top = 340;
  const legendH = 60;
  const H = top + blockRows * (blockH + GT.blockGap) - GT.blockGap + 30 + legendH + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: upper(input.cupName), chip: upper(input.chip) });

  const colW = (W - 80 - (cols - 1) * GT.colGap) / cols;
  for (const [i, g] of input.groups.entries()) {
    const x = 40 + (i % cols) * (colW + GT.colGap);
    const y = top + Math.floor(i / cols) * (blockH + GT.blockGap);
    await groupBlock(ctx, x, y, colW, g.letter, g.rows, input.advance, input.bestExtra);
  }

  // Açıklama: kırmızı = elemeye çıkar, gümüş = en iyi sıradakiler yarışı
  const ly = top + blockRows * (blockH + GT.blockGap) - GT.blockGap + 30;
  const legend: Array<[string, string]> = [[C.red, `İlk ${input.advance} elemeye çıkar`]];
  if (input.bestExtra > 0) legend.push([C.silver, `En iyi ${input.bestExtra} ${input.advance + 1}. de çıkar`]);
  let lx = 50;
  for (const [color, label] of legend) {
    slant(ctx, lx, ly + 14, 40, 26, 8);
    ctx.fillStyle = color;
    ctx.fill();
    text(ctx, label, lx + 54, ly + 28, { max: 460, weight: 600, px: 26, color: C.silver });
    lx += 560;
  }

  footer(ctx, W, H, input.note, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Fikstür (maç günü / eleme turu)

export interface FixtureRowInput {
  /** Sol etiket: büyük ("A", "1") ve küçük ("GRUP", "1. MAÇ") */
  readonly tag: string;
  readonly tagSmall: string;
  readonly home: KupaTeam;
  readonly away: KupaTeam;
  /** Oynandıysa "2 - 1"; değilse null (VS) */
  readonly score: string | null;
  /** Skorun altındaki küçük not ("TOPLAM 3-2") */
  readonly sub?: string;
}

export interface CupFixtureImageInput {
  readonly cupName: string;
  /** null → alt bantta sezon yazmaz (1v1 turnuva sezonsuz olabilir) */
  readonly seasonNumber: number | null;
  readonly title: string;
  readonly chip: string;
  readonly rows: readonly FixtureRowInput[];
  readonly note: string;
}

const FR = { h: 92, gap: 14, tag: 120, logo: 76, center: 170 } as const;

export async function renderCupFixtureImage(input: CupFixtureImageInput): Promise<Buffer> {
  ensureFonts();
  const W = 1200;
  const top = 340;
  const n = Math.max(1, input.rows.length);
  const H = top + n * (FR.h + FR.gap) - FR.gap + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: upper(input.title), chip: upper(input.chip) });

  const x0 = 40;
  const nameW = (W - 80 - FR.tag - 12 - FR.logo * 2 - FR.center - 4 * 10) / 2;
  for (const [i, r] of input.rows.entries()) {
    const y = top + i * (FR.h + FR.gap);
    const cy = y + FR.h / 2;
    // etiket
    slant(ctx, x0, y + 6, FR.tag, FR.h - 12, 14);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, r.tag, x0 + FR.tag / 2, cy - 10, { max: FR.tag - 30, weight: 900, px: 40, color: C.white, align: "center" });
    text(ctx, upper(r.tagSmall), x0 + FR.tag / 2, cy + 24, { max: FR.tag - 30, weight: 600, px: 18, color: "#ffd9db", align: "center" });
    let x = x0 + FR.tag + 12;
    // satır paneli
    chamfer(ctx, x, y, W - 40 - x, FR.h, 18, "diag");
    panel(ctx, y, FR.h, { stroke: r.score ? C.red : C.line, lineWidth: 2 });
    await teamLogo(ctx, r.home, x + 10, y + 8, FR.logo, FR.h - 16);
    x += FR.logo + 20;
    text(ctx, upper(r.home.name), x + nameW - 10, cy + 1, { max: nameW - 20, weight: 700, px: 34, min: 18, color: C.white, align: "right" });
    x += nameW + 10;
    hexCell(ctx, x, y + 12, FR.center, FR.h - 24);
    ctx.fillStyle = r.score ? C.red : "#222226";
    ctx.fill();
    text(ctx, r.score ?? "VS", x + FR.center / 2, r.sub ? cy - 8 : cy + 1, { max: FR.center - 30, weight: 900, px: r.score ? 42 : 34, color: r.score ? C.white : C.red, align: "center" });
    if (r.sub) text(ctx, upper(r.sub), x + FR.center / 2, cy + 22, { max: FR.center - 30, weight: 600, px: 16, color: "#ffd9db", align: "center" });
    x += FR.center + 10;
    text(ctx, upper(r.away.name), x + 10, cy + 1, { max: nameW - 20, weight: 700, px: 34, min: 18, color: C.white });
    x += nameW + 10;
    await teamLogo(ctx, r.away, x, y + 8, FR.logo, FR.h - 16);
  }
  if (input.rows.length === 0) text(ctx, "Maç yok", W / 2, top + FR.h / 2, { max: W - 100, weight: 600, px: 40, color: C.muted, align: "center" });

  footer(ctx, W, H, input.note, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Eleme ağacı

export interface BracketTie {
  /** null: henüz belli değil (önceki turun galibi) */
  readonly first: KupaTeam | null;
  readonly second: KupaTeam | null;
  /** Toplam skor (oynanan ayaklar); hiç oynanmadıysa null */
  readonly aggFirst: number | null;
  readonly aggSecond: number | null;
  /** "1-0 · 2-2" gibi ayak skorları; "YETKİLİ KARARI" eklenebilir */
  readonly detail: string;
  readonly winner: "first" | "second" | null;
}

export interface BracketImageInput {
  readonly cupName: string;
  readonly seasonNumber: number | null;
  readonly chip: string;
  /** İlk eleme turundan finale; her tur bir öncekinin yarısı kadar eşleşme */
  readonly rounds: ReadonlyArray<{ readonly label: string; readonly ties: readonly BracketTie[] }>;
  readonly note: string;
}

const BR = { boxH: 118, slot: 150, colGap: 60, line: 46 } as const;

async function bracketBox(ctx: SKRSContext2D, x: number, y: number, w: number, t: BracketTie, final: boolean): Promise<void> {
  chamfer(ctx, x, y, w, BR.boxH, 14, "diag");
  panel(ctx, y, BR.boxH, final ? { hot: true, stroke: GOLD, lineWidth: 3 } : { stroke: t.winner ? C.red : C.line, lineWidth: 2 });
  const lines: Array<[KupaTeam | null, number | null, boolean]> = [
    [t.first, t.aggFirst, t.winner === "first"],
    [t.second, t.aggSecond, t.winner === "second"],
  ];
  for (const [i, [team, agg, won]] of lines.entries()) {
    const ly = y + 8 + i * BR.line;
    const cy = ly + BR.line / 2;
    if (team) await teamLogo(ctx, team, x + 10, ly + 4, BR.line - 8, BR.line - 8);
    text(ctx, team ? upper(team.name) : "?", x + BR.line + 14, cy + 1, { max: w - BR.line - 80, weight: won ? 900 : 700, px: 26, min: 14, color: team ? (won || t.winner === null ? C.white : C.muted) : C.muted });
    if (agg !== null) {
      slant(ctx, x + w - 58, ly + 7, 48, BR.line - 14, 8);
      ctx.fillStyle = won ? C.red : "#2a2a2e";
      ctx.fill();
      text(ctx, String(agg), x + w - 34, cy + 1, { max: 40, weight: 900, px: 26, color: C.white, align: "center" });
    }
  }
  if (t.detail) text(ctx, upper(t.detail), x + w / 2, y + BR.boxH - 14, { max: w - 30, weight: 600, px: 17, min: 12, color: C.muted, align: "center" });
}

export async function renderBracketImage(input: BracketImageInput): Promise<Buffer> {
  ensureFonts();
  const cols = Math.max(1, input.rounds.length);
  const W = cols >= 3 ? 1600 : 1200;
  const top = 360;
  const firstTies = Math.max(1, input.rounds[0]?.ties.length ?? 1);
  const bodyH = firstTies * BR.slot;
  const H = top + 60 + bodyH + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: upper(input.cupName), chip: upper(input.chip) });

  const colW = (W - 80 - (cols - 1) * BR.colGap) / cols;
  const bodyTop = top + 60;
  // Her eşleşmenin dikey merkezi: ilk turda eşit aralık, sonrakilerde iki "çocuğun" ortası.
  let centers: number[] = Array.from({ length: firstTies }, (_, i) => bodyTop + i * BR.slot + BR.slot / 2);
  for (const [c, round] of input.rounds.entries()) {
    const x = 40 + c * (colW + BR.colGap);
    slant(ctx, x, top, colW, 44, 12);
    ctx.fillStyle = c === cols - 1 ? GOLD : C.red;
    ctx.fill();
    text(ctx, upper(round.label), x + colW / 2, top + 23, { max: colW - 30, weight: 900, px: 28, color: c === cols - 1 ? "#1a1406" : C.white, align: "center" });
    if (c > 0) {
      const prev = centers;
      centers = [];
      for (let i = 0; i + 1 < prev.length; i += 2) centers.push((prev[i]! + prev[i + 1]!) / 2);
      // bağlantı çizgileri
      ctx.strokeStyle = C.redDark;
      ctx.lineWidth = 3;
      for (let i = 0; i < centers.length; i++) {
        const a = prev[i * 2]!;
        const b = prev[i * 2 + 1]!;
        const xm = x - BR.colGap / 2;
        ctx.beginPath();
        ctx.moveTo(x - BR.colGap, a);
        ctx.lineTo(xm, a);
        ctx.lineTo(xm, b);
        ctx.lineTo(x - BR.colGap, b);
        ctx.moveTo(xm, centers[i]!);
        ctx.lineTo(x, centers[i]!);
        ctx.stroke();
      }
    }
    for (const [i, t] of round.ties.entries()) {
      const cy = centers[i];
      if (cy === undefined) continue;
      await bracketBox(ctx, x, cy - BR.boxH / 2, colW, t, c === cols - 1);
    }
  }

  footer(ctx, W, H, input.note, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Şampiyon

export interface CupChampionInput {
  readonly cupName: string;
  readonly seasonNumber: number | null;
  readonly team: KupaTeam;
  /** Final: "ŞAMPİYON 2 - 1 RAKİP" satırı için */
  readonly finalLine: string;
  /** Finale giden yol: "Son 16 · X · toplam 3-1" */
  readonly path: readonly string[];
  readonly roster: ReadonlyArray<{ readonly name: string; readonly avatarPath: string | null; readonly captain: boolean }>;
}

function star(ctx: SKRSContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
}

export async function renderCupChampionImage(input: CupChampionInput): Promise<Buffer> {
  ensureFonts();
  const W = 1200;
  const heroH = 560;
  const pathH = input.path.length > 0 ? 64 + input.path.length * 58 + 30 : 0;
  const rosterRows = Math.ceil(input.roster.length / 2);
  const rosterH = input.roster.length > 0 ? 64 + rosterRows * 96 + 30 : 0;
  const H = 340 + heroH + 40 + pathH + rosterH + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: 340 + heroH / 2, h: 700 } });
  let y = (await header(ctx, W, { kicker: "ŞAMPİYON", title: upper(input.cupName), chip: input.seasonNumber === null ? "ŞAMPİYON" : `${input.seasonNumber}. SEZON` })) + 10;

  chamfer(ctx, 50, y, W - 100, heroH, 36, "diag");
  panel(ctx, y, heroH, { hot: true, stroke: GOLD, lineWidth: 5 });
  const glow = ctx.createRadialGradient(W / 2, y + 230, 20, W / 2, y + 230, 380);
  glow.addColorStop(0, "rgba(242, 194, 48, 0.35)");
  glow.addColorStop(1, "rgba(242, 194, 48, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(50, y, W - 100, heroH);
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.shadowBlur = 40;
  await teamLogo(ctx, input.team, W / 2 - 160, y + 50, 320, 320);
  ctx.restore();
  for (const [i, dx] of [-1, 0, 1].entries()) {
    star(ctx, W / 2 + dx * 70, y + 36 + (i === 1 ? -6 : 0), i === 1 ? 26 : 20);
    ctx.fillStyle = GOLD;
    ctx.fill();
  }
  ctx.save();
  ctx.shadowColor = "rgba(242, 194, 48, 0.45)";
  ctx.shadowBlur = 30;
  text(ctx, upper(input.team.name), W / 2, y + 430, { max: W - 200, weight: 900, px: 96, min: 40, color: GOLD, align: "center" });
  ctx.restore();
  text(ctx, upper(input.finalLine), W / 2, y + 510, { max: W - 180, weight: 700, px: 34, min: 18, color: C.white, align: "center" });
  y += heroH + 40;

  if (input.path.length > 0) {
    y = sectionTitle(ctx, y, "Kupaya Giden Yol");
    for (const p of input.path) {
      chamfer(ctx, 50, y, W - 100, 46, 12, "diag");
      panel(ctx, y, 46, { stroke: C.line, lineWidth: 2 });
      text(ctx, p, 80, y + 24, { max: W - 160, weight: 600, px: 26, min: 16, color: C.silver });
      y += 58;
    }
    y += 30;
  }

  if (input.roster.length > 0) {
    y = sectionTitle(ctx, y, "Şampiyon Kadro");
    const colW = (W - 100 - 30) / 2;
    for (const [i, p] of input.roster.entries()) {
      const x = 50 + (i % 2) * (colW + 30);
      const ry = y + Math.floor(i / 2) * 96;
      chamfer(ctx, x, ry, colW, 82, 14, "diag");
      panel(ctx, ry, 82, { stroke: p.captain ? GOLD : C.line, lineWidth: 2 });
      await avatar(ctx, p.avatarPath, p.name, x + 50, ry + 41, 56, 4);
      text(ctx, p.name, x + 96, ry + 42, { max: colW - 180, weight: 900, px: 32, min: 16, color: C.white });
      if (p.captain) {
        slant(ctx, x + colW - 80, ry + 24, 60, 34, 9);
        ctx.fillStyle = GOLD;
        ctx.fill();
        text(ctx, "C", x + colW - 50, ry + 41, { max: 40, weight: 900, px: 24, color: "#1a1406", align: "center" });
      }
    }
  }

  footer(ctx, W, H, input.cupName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
