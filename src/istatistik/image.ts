// Krallık görselleri: TYL görsel diliyle (gorsel/tyl.ts) koddan çizilir; şablon dosyası yoktur.
//   Gol / asist / CS krallığı (1200×1200): ilk 3 — sıra, profil resmi, isim, takım, sayı.
//   Haftanın oyuncusu (1200×1500): büyük profil resmi, mevki, takım logosu, gol / asist / CS.
//   Haftanın takımı (1200×1500): sahada mevki başına ilk 4 (FW üstte, GK altta), solda 4 yedek.
// Oyuncu adları kayıttaki gibi yazılır (büyük harfe çevrilmez: "i" → "İ" oyun içi adı bozar). Profil resmi ve takım logosu yolları çağırandan gelir (veritabanı/DATA_DIR bilgisi burada yok). Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { C, avatar, background, brandLogo, chamfer, ensureFonts, fitText, footer, header, panel, slant, teamLogo, text, upper } from "../gorsel/tyl.ts";
import type { Position } from "../kayit/positions.ts";
import { POSITIONS } from "../kayit/positions.ts";
import type { TeamOfWeek } from "./rank.ts";
import type { PlayerTotals } from "./stats.ts";

export type LeaderKind = "goals" | "assists" | "cleanSheets";

/** Görsellerin dosya yolu çözücüleri: kayıttaki göreli yoldan diskteki tam yola (yoksa null). */
export interface ImagePaths {
  readonly avatarPath?: (p: PlayerTotals) => string | null;
  readonly teamLogoPath?: (teamId: number) => string | null;
}

const W = 1200;

// ---------------------------------------------------------------- Krallık tabloları

const LEADER_TITLE: Record<LeaderKind, string> = { goals: "GOL KRALLIĞI", assists: "ASİST KRALLIĞI", cleanSheets: "CS KRALLIĞI" };
const LEADER_UNIT: Record<LeaderKind, string> = { goals: "GOL", assists: "ASİST", cleanSheets: "CS" };

export interface LeadersMeta extends ImagePaths {
  readonly leagueName?: string;
  readonly seasonNumber?: number;
  /** Başlık altındaki etiket (ör. "1. LİG · 3. HAFTA SONU", "SEZON FİNALİ") */
  readonly chip?: string;
}

/** Gol / asist / CS kralı: ilk 3 (fazlası sığmaz). */
export async function renderLeadersImage(kind: LeaderKind, rows: readonly PlayerTotals[], meta: LeadersMeta = {}): Promise<Buffer> {
  ensureFonts();
  const H = 1200;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W * 0.78, cy: 620, h: 900 } });
  await header(ctx, W, { kicker: "TYL", title: LEADER_TITLE[kind], ...(meta.chip ? { chip: meta.chip } : {}) });

  const top = 370;
  const rowH = 208;
  const gap = 28;
  const k = 34;
  const rankW = 150;
  const valW = 210;
  for (let i = 0; i < 3; i++) {
    const y = top + i * (rowH + gap);
    const row = rows[i];
    const cy = y + rowH / 2;
    // sıra bloğu
    slant(ctx, 40, y, rankW, rowH, k);
    if (i === 0) {
      ctx.fillStyle = C.red;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#ff4a52";
      ctx.stroke();
    } else panel(ctx, y, rowH, { stroke: "#4a4a50" });
    text(ctx, String(i + 1), 40 + rankW / 2, cy + 4, { max: rankW - 60, weight: 900, px: 150, color: C.white, align: "center" });
    // oyuncu paneli
    const mainX = 40 + rankW + 14;
    const mainW = W - 40 - valW - 14 - mainX;
    slant(ctx, mainX, y, mainW, rowH, k);
    panel(ctx, y, rowH, i === 0 ? { hot: true } : { stroke: "#4a4a50" });
    // sayı paneli
    const valX = mainX + mainW + 14;
    slant(ctx, valX, y, valW, rowH, k);
    panel(ctx, y, rowH, { hot: true });
    if (!row) {
      text(ctx, "—", mainX + mainW / 2, cy, { max: 200, weight: 700, px: 60, color: C.muted, align: "center" });
      continue;
    }
    const d = 138;
    const ax = mainX + k + 20 + d / 2;
    await avatar(ctx, meta.avatarPath?.(row) ?? null, row.gameName, ax, cy, d, 5);
    const tx = ax + d / 2 + 30;
    const tMax = mainX + mainW - k - 20 - tx;
    text(ctx, row.gameName, tx, cy - 26, { max: tMax, weight: 900, px: 70, min: 36, color: C.white });
    const logoSize = 44;
    await teamLogo(ctx, { name: row.teamName, logoPath: meta.teamLogoPath?.(row.teamId) ?? null }, tx, cy + 22, logoSize, logoSize);
    text(ctx, upper(row.teamName), tx + logoSize + 12, cy + 46, { max: tMax - logoSize - 12, weight: 600, px: 36, min: 22, color: C.silver });
    text(ctx, String(row[kind]), valX + valW / 2, cy - 14, { max: valW - k * 2, weight: 900, px: 118, min: 60, color: C.white, align: "center" });
    text(ctx, LEADER_UNIT[kind], valX + valW / 2, cy + 62, { max: valW - k * 2, weight: 700, px: 30, color: "#ff9aa0", align: "center" });
  }

  footer(ctx, W, H, meta.leagueName ?? "", meta.seasonNumber ?? null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Haftanın oyuncusu (maçın adamı)

export interface MvpImageInput {
  readonly seasonNumber: number;
  /** Biten hafta (kartta "N. HAFTA") */
  readonly round: number;
  readonly leagueName: string;
  readonly player: PlayerTotals;
  /** Profil resminin diskteki tam yolu (yoksa baş harfler) */
  readonly avatarPath: string | null;
  /** Oyuncunun takım logosunun diskteki tam yolu (yoksa baş harf rozeti) */
  readonly teamLogoPath: string | null;
}

/** Sayı kutusu: pahlı panel, üstte kırmızı şerit, büyük sayı ve etiket. */
function statBox(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, value: number, label: string): void {
  chamfer(ctx, x, y, w, h, 30);
  panel(ctx, y, h, { lineWidth: 4 });
  ctx.fillStyle = C.red;
  ctx.fillRect(x + w / 2 - 50, y - 3, 100, 8);
  text(ctx, String(value), x + w / 2, y + h * 0.45, { max: w - 40, weight: 900, px: 124, min: 60, color: C.white, align: "center" });
  text(ctx, label, x + w / 2, y + h * 0.82, { max: w - 40, weight: 700, px: 38, color: "#ff9aa0", align: "center" });
}

export async function renderMvpImage(input: MvpImageInput): Promise<Buffer> {
  ensureFonts();
  const H = 1500;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: 640, h: 1000 } });
  await header(ctx, W, { kicker: "TYL", title: "HAFTANIN OYUNCUSU", chip: `${upper(input.leagueName)} · ${input.round}. HAFTA` });

  // Profil resmi: kırmızı parıltı + beyaz ve kırmızı halka
  const cx = W / 2;
  const cy = 610;
  const d = 420;
  ctx.save();
  ctx.shadowColor = "rgba(255, 30, 40, 0.85)";
  ctx.shadowBlur = 80;
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 + 26, 0, Math.PI * 2);
  ctx.fillStyle = C.red;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 + 14, 0, Math.PI * 2);
  ctx.fillStyle = C.white;
  ctx.fill();
  await avatar(ctx, input.avatarPath, input.player.gameName, cx, cy, d, 0);

  // Mevki rozeti (sol alt) ve takım logosu (sağ alt) halkanın üstüne biner
  const off = (d / 2 + 14) * Math.SQRT1_2;
  if (input.player.position) {
    const pw = 150;
    const ph = 62;
    const px = cx - off - pw / 2;
    const py = cy + off - ph / 2;
    slant(ctx, px, py, pw, ph, 16);
    ctx.fillStyle = C.red;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.white;
    ctx.stroke();
    text(ctx, POSITIONS[input.player.position].short, px + pw / 2, py + ph / 2 + 2, { max: pw - 40, weight: 900, px: 42, color: C.white, align: "center" });
  }
  const b = 150;
  const bx = cx + off;
  const by = cy + off;
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
  ctx.shadowBlur = 20;
  ctx.beginPath();
  ctx.arc(bx, by, b / 2, 0, Math.PI * 2);
  ctx.fillStyle = "#111113";
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(bx, by, b / 2, 0, Math.PI * 2);
  ctx.lineWidth = 6;
  ctx.strokeStyle = C.red;
  ctx.stroke();
  const inner = b * 0.64;
  await teamLogo(ctx, { name: input.player.teamName, logoPath: input.teamLogoPath }, bx - inner / 2, by - inner / 2, inner, inner);

  // İsim ve takım
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
  ctx.shadowBlur = 16;
  text(ctx, input.player.gameName, cx, 950, { max: W - 140, weight: 900, px: 120, min: 56, color: C.white, align: "center" });
  ctx.restore();
  text(ctx, upper(input.player.teamName), cx, 1036, { max: W - 240, weight: 600, px: 46, min: 28, color: C.silver, align: "center" });

  // Gol / asist / CS
  const bw = 320;
  const gap = 30;
  const bxs = cx - (bw * 3 + gap * 2) / 2;
  const values = [input.player.goals, input.player.assists, input.player.cleanSheets];
  const labels = ["GOL", "ASİST", "CS"];
  for (let i = 0; i < 3; i++) statBox(ctx, bxs + i * (bw + gap), 1110, bw, 230, values[i]!, labels[i]!);

  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Haftanın takımı

export interface TeamOfWeekImageInput extends ImagePaths {
  readonly seasonNumber: number;
  readonly round: number;
  readonly leagueName: string;
  readonly team: TeamOfWeek;
}

const PITCH = { x: 450, y: 40, w: 710, h: 1330 } as const;
/** Saha yuvalarının dikey merkezleri: FW üstte, GK altta (şablondaki sıra) */
const SLOT_CY: Record<Position, number> = { fw: 300, os: 560, def: 850, gk: 1110 };

function drawPitch(ctx: SKRSContext2D): void {
  const { x, y, w, h } = PITCH;
  ctx.fillStyle = "rgba(20, 2, 4, 0.55)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = C.red;
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, w, h);
  const mid = y + h / 2;
  ctx.beginPath();
  ctx.moveTo(x, mid);
  ctx.lineTo(x + w, mid);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + w / 2, mid, 110, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + w / 2, mid, 7, 0, Math.PI * 2);
  ctx.fillStyle = C.red;
  ctx.fill();
  for (const top of [true, false]) {
    const by = top ? y : y + h;
    const dir = top ? 1 : -1;
    const bigW = w * 0.62;
    const smallW = w * 0.32;
    ctx.strokeRect(x + (w - bigW) / 2, top ? by : by - 180, bigW, 180);
    ctx.strokeRect(x + (w - smallW) / 2, top ? by : by - 80, smallW, 80);
    ctx.beginPath();
    ctx.arc(x + w / 2, by + dir * 180, 80, top ? 0 : Math.PI, top ? Math.PI : Math.PI * 2);
    ctx.stroke();
    for (const side of [0, 1]) {
      ctx.beginPath();
      ctx.arc(x + side * w, by, 26, top ? (side ? Math.PI / 2 : 0) : side ? Math.PI : Math.PI * 1.5, top ? (side ? Math.PI : Math.PI / 2) : side ? Math.PI * 1.5 : Math.PI * 2);
      ctx.stroke();
    }
  }
}

function statLine(p: PlayerTotals): string {
  const parts: string[] = [];
  if (p.goals) parts.push(`${p.goals} GOL`);
  if (p.assists) parts.push(`${p.assists} ASİST`);
  if (p.cleanSheets) parts.push(`${p.cleanSheets} CS`);
  // CS'siz kaleci (en az gol yiyen olarak seçildi): yenilen gol yazılır.
  if (!p.cleanSheets && p.position === "gk" && p.conceded !== undefined) parts.push(`${p.conceded} GOL YEDİ`);
  return parts.join(" · ") || "—";
}

export async function renderTeamOfWeekImage(input: TeamOfWeekImageInput): Promise<Buffer> {
  ensureFonts();
  const H = 1500;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: 230, cy: 1100, h: 520 } });
  drawPitch(ctx);

  // Sol sütun: logo, başlık, hafta, yedekler
  const colX = 40;
  const colW = PITCH.x - 40 - colX;
  const logo = await brandLogo();
  if (logo) {
    const lh = 300;
    const lw = (logo.width * lh) / logo.height;
    ctx.save();
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 50;
    ctx.drawImage(logo, colX + (colW - lw) / 2, 50, lw, lh);
    ctx.restore();
  }
  // "HAFTANIN" kontur, "TAKIMI" dolu
  const hx = colX + colW / 2;
  const hs = fitText(ctx, "HAFTANIN", colW, 900, 96, 50);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeStyle = C.red;
  ctx.strokeText(hs, hx, 420);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  text(ctx, "TAKIMI", hx, 508, { max: colW, weight: 900, px: 110, color: C.white, align: "center" });
  const chip = `${input.round}. HAFTA`;
  slant(ctx, colX + 40, 574, colW - 80, 56, 16);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, chip, hx, 604, { max: colW - 120, weight: 700, px: 36, color: C.white, align: "center" });

  text(ctx, "YEDEKLER", colX, 700, { max: colW, weight: 700, px: 34, color: C.muted });
  ctx.fillStyle = C.red;
  ctx.fillRect(colX, 726, 60, 4);
  const subOrder = ["gk", "def", "os", "fw"] as const;
  for (const [i, pos] of subOrder.entries()) {
    const p = input.team.subs[pos];
    const y = 752 + i * 108;
    chamfer(ctx, colX, y, colW, 92, 16, "diag");
    panel(ctx, y, 92, { stroke: "#4a4a50" });
    slant(ctx, colX + 12, y + 20, 86, 52, 12);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, POSITIONS[pos].short, colX + 55, y + 47, { max: 70, weight: 900, px: 32, color: C.white, align: "center" });
    text(ctx, p ? p.gameName : "—", colX + 116, y + 34, { max: colW - 132, weight: 700, px: 38, min: 22, color: p ? C.white : C.muted });
    if (p) text(ctx, upper(p.teamName), colX + 116, y + 68, { max: colW - 132, weight: 600, px: 24, min: 16, color: C.silver });
  }

  // Saha: ilk 4
  for (const pos of ["fw", "os", "def", "gk"] as const) {
    const p = input.team.starters[pos];
    const cy = SLOT_CY[pos];
    const d = 150;
    const ax = PITCH.x + 40 + d / 2;
    const px = ax + d / 2 - 10;
    const pw = PITCH.x + PITCH.w - 34 - px;
    const ph = 150;
    chamfer(ctx, px, cy - ph / 2, pw, ph, 22, "diag");
    panel(ctx, cy - ph / 2, ph, { hot: true, lineWidth: 4 });
    await avatar(ctx, p ? (input.avatarPath?.(p) ?? null) : null, p?.gameName ?? "?", ax, cy, d, 6);
    const tx = px + 42;
    const tMax = pw - 70;
    slant(ctx, tx, cy - 62, 84, 40, 10);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, POSITIONS[pos].short, tx + 42, cy - 41, { max: 70, weight: 900, px: 28, color: C.white, align: "center" });
    if (!p) {
      text(ctx, "—", tx, cy + 12, { max: tMax, weight: 700, px: 52, color: C.muted });
      continue;
    }
    text(ctx, p.gameName, tx, cy + 10, { max: tMax, weight: 900, px: 56, min: 28, color: C.white });
    text(ctx, `${upper(p.teamName)}  ·  ${statLine(p)}`, tx, cy + 52, { max: tMax, weight: 600, px: 28, min: 18, color: "#ff9aa0" });
  }

  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
