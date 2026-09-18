// Fikstür ve puan tablosu görselleri (PNG) — TPL şablonu: kırmızı sol şerit, dikey "Türkiye Premier League",
// ay-yıldız, üstte/altta TPL logosu, beyaz zemin, kırmızı/gri takım barları, #türkiyenineniyisi #sezonNN.
// Saf çizim: Discord'a ve veritabanına bağımlı değil. Yazı tipi assets/fonts (Inter, OFL); marka logosu assets/brand/*.png.

import { GlobalFonts, createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Match } from "../db/matches.ts";
import type { StandingRow } from "./standings.ts";

// ---------------------------------------------------------------- Kaynaklar

const ASSETS = fileURLToPath(new URL("../../assets/", import.meta.url));
let fontsReady = false;
function ensureFonts(): void {
  if (fontsReady) return;
  for (const file of ["Inter-Regular.ttf", "Inter-SemiBold.ttf", "Inter-Bold.ttf", "Inter-ExtraBold.ttf"]) {
    GlobalFonts.registerFromPath(`${ASSETS}fonts/${file}`, "Inter");
  }
  fontsReady = true;
}
const font = (weight: 400 | 600 | 700 | 800, px: number) => `${weight} ${px}px Inter`;

let brandLogo: Image | null | undefined;
/** assets/brand içindeki ilk PNG/JPG marka logosu; yoksa null (yer tutucu çizilir). */
async function brandLogoImage(): Promise<Image | null> {
  if (brandLogo !== undefined) return brandLogo;
  brandLogo = null;
  const dir = `${ASSETS}brand/`;
  if (existsSync(dir)) {
    const file = readdirSync(dir).find((f) => /\.(png|jpe?g|webp)$/i.test(f));
    if (file) {
      try {
        brandLogo = await loadImage(`${dir}${file}`);
      } catch {
        brandLogo = null;
      }
    }
  }
  return brandLogo;
}

const logoCache = new Map<string, Image | null>();
async function teamLogoImage(path: string | null): Promise<Image | null> {
  if (!path || !existsSync(path)) return null;
  if (logoCache.has(path)) return logoCache.get(path)!;
  try {
    const img = await loadImage(path);
    logoCache.set(path, img);
    return img;
  } catch {
    logoCache.set(path, null);
    return null;
  }
}

// ---------------------------------------------------------------- Tema (şablondan)

const W = 1200;
const BAND = 250; // sol kırmızı şerit genişliği
const CONTENT_X = BAND + 20;
const CONTENT_CX = BAND + (W - BAND) / 2;
const C = {
  red: "#b3121b",
  redDark: "#8e0e15",
  white: "#ffffff",
  black: "#111111",
  homeBar: "#ef5c63",
  homeEdge: "#c4343c",
  awayBar: "#5b5b5b",
  awayEdge: "#3d3d3d",
  box: "#d9d9d9",
  boxEdge: "#a8a8a8",
  weekBar: "#111111",
  weekEdge: "#8a8a8a",
  headerBar: "#f5d3d6",
  rowBar: "#e4e4e4",
  logoCell: "#f1c4c8",
  text: "#111111",
  muted: "#666666",
} as const;

export interface ImageTeam {
  readonly id: number;
  readonly name: string;
  /** Diskteki tam yol; yoksa/okunamazsa baş harf rozeti çizilir. */
  readonly logoPath: string | null;
}
export type ImageTeamMap = ReadonlyMap<number, ImageTeam>;

// ---------------------------------------------------------------- Ortak çizimler

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 3): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/** Metni sığdır: önce yazı boyutunu küçült (min'e kadar), yine sığmazsa … ile kes. Kullanılan fontu ayarlar. */
function fitText(ctx: SKRSContext2D, text: string, maxWidth: number, weight: 400 | 600 | 700 | 800, px: number, minPx: number): string {
  let size = px;
  ctx.font = font(weight, size);
  while (ctx.measureText(text).width > maxWidth && size > minPx) {
    size -= 2;
    ctx.font = font(weight, size);
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function drawImageContain(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** Marka logosu; dosya yoksa kırmızı çerçeveli "TPL" yer tutucu. */
async function drawBrandLogo(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, onRed: boolean): Promise<void> {
  const img = await brandLogoImage();
  if (img) {
    drawImageContain(ctx, img, x, y, w, h);
    return;
  }
  roundRect(ctx, x, y, w, h, 18, onRed ? "rgba(255,255,255,0.14)" : "#ffffff", onRed ? "#ffffff" : C.red, 4);
  ctx.fillStyle = onRed ? C.white : C.red;
  ctx.font = font(800, Math.round(w * 0.36));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("TPL", x + w / 2, y + h / 2 + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function drawCrescentStar(ctx: SKRSContext2D, cx: number, cy: number, r: number): void {
  ctx.save();
  ctx.fillStyle = C.white;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.red;
  ctx.beginPath();
  ctx.arc(cx + r * 0.32, cy, r * 0.82, 0, Math.PI * 2);
  ctx.fill();
  // yıldız
  const sx = cx + r * 0.98;
  const sy = cy;
  const R = r * 0.36;
  const rIn = R * 0.42;
  ctx.fillStyle = C.white;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? R : rIn;
    const a = -Math.PI / 2 + Math.PI * 0.2 * i + Math.PI * 0.5; // sivri ucu sağa bakan yıldız
    const px = sx + rad * Math.cos(a);
    const py = sy + rad * Math.sin(a);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Zemin, sol şerit, dikey yazı, ay-yıldız, üst-alt logolar, hashtag'ler, filigran. Başlık için üst boşluğu döner. */
async function frame(ctx: SKRSContext2D, H: number, title: string, seasonNumber: number): Promise<void> {
  // Kırmızı zemin; üzerine alt-sol köşesi yuvarlatılmış beyaz içerik paneli (şablondaki kavis)
  ctx.fillStyle = C.red;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.redDark;
  ctx.fillRect(BAND - 6, 0, 6, H);
  ctx.fillStyle = C.white;
  ctx.beginPath();
  ctx.roundRect(BAND, 0, W - BAND, H, [0, 0, 0, 140]);
  ctx.fill();

  // Filigran (marka logosu, çok soluk)
  const logo = await brandLogoImage();
  if (logo) {
    ctx.save();
    ctx.globalAlpha = 0.06;
    drawImageContain(ctx, logo, CONTENT_CX - 380, H / 2 - 420, 760, 840);
    ctx.restore();
  }

  // Üst logo (şerit içinde)
  await drawBrandLogo(ctx, 38, 40, 176, 220, true);

  // Dikey yazı
  ctx.save();
  ctx.translate(BAND / 2 + 8, 300 + (H - 300 - 330) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = C.white;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const vText = "Türkiye Premier League";
  fitText(ctx, vText, H - 300 - 330 - 40, 800, 88, 48);
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;
  ctx.fillText(vText, 0, 0);
  ctx.restore();

  // Ay-yıldız (şeridin altında)
  drawCrescentStar(ctx, 100, H - 150, 70);

  // Başlık
  ctx.fillStyle = C.black;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  fitText(ctx, title, W - CONTENT_X - 40, 800, 104, 60);
  ctx.fillText(title, CONTENT_CX, 150);
  ctx.textAlign = "left";

  // Alt logo (ortada) + hashtag'ler (sağ alt)
  await drawBrandLogo(ctx, CONTENT_CX - 60, H - 300, 120, 150, false);
  ctx.fillStyle = C.red;
  ctx.textAlign = "right";
  ctx.font = font(800, 42);
  ctx.fillText("#türkiyenineniyisi", W - 40, H - 88);
  ctx.fillText(`#sezon${seasonNumber}`, W - 40, H - 36);
  ctx.textAlign = "left";
}

const BADGE_COLORS = ["#5865f2", "#eb459e", "#2ecc71", "#e67e22", "#e74c3c", "#1abc9c", "#3498db", "#9b59b6", "#f1c40f", "#16a085"];
function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) | 0;
  return h;
}
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : (parts[0]?.[1] ?? "");
  return (first + second).toLocaleUpperCase("tr-TR");
}

/** Takım logosu kutusu: gri kutu içinde logo; logo yoksa baş harf rozeti. */
async function drawTeamBox(ctx: SKRSContext2D, team: ImageTeam | undefined, x: number, y: number, size: number, fill: string = C.box, edge: string | undefined = C.boxEdge): Promise<void> {
  roundRect(ctx, x, y, size, size, Math.round(size * 0.14), fill, edge, 3);
  const img = await teamLogoImage(team?.logoPath ?? null);
  const pad = Math.round(size * 0.1);
  if (img) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + 2, y + 2, size - 4, size - 4, Math.round(size * 0.12));
    ctx.clip();
    drawImageContain(ctx, img, x + pad, y + pad, size - pad * 2, size - pad * 2);
    ctx.restore();
    return;
  }
  const name = team?.name ?? "?";
  const color = BADGE_COLORS[Math.abs(hash(name)) % BADGE_COLORS.length]!;
  roundRect(ctx, x + pad, y + pad, size - pad * 2, size - pad * 2, Math.round(size * 0.1), color);
  ctx.fillStyle = C.white;
  ctx.font = font(800, Math.round(size * 0.34));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initials(name), x + size / 2, y + size / 2 + 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

// ---------------------------------------------------------------- Fikstür (bir hafta)

export interface WeekImageInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly round: number;
  readonly totalRounds: number;
  readonly matches: readonly Match[];
  /** Bu hafta bay geçen takımlar */
  readonly byes: readonly number[];
  readonly teams: ImageTeamMap;
}

/** Haftanın fikstürü: kırmızı bar ev sahibi, gri bar deplasman, iki yanda logo kutuları. Skor gösterilmez. */
export async function renderWeekImage(input: WeekImageInput): Promise<Buffer> {
  ensureFonts();
  const TOP = 340;
  const PITCH = 160;
  const BYE_H = 70;
  const H = TOP + input.matches.length * PITCH + input.byes.length * (BYE_H + 16) + 380;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await frame(ctx, H, "FİKSTÜR", input.seasonNumber);

  // Hafta etiketi (siyah bar)
  const label = `${input.round}. HAFTA`;
  roundRect(ctx, CONTENT_CX - 190, 195, 380, 90, 14, C.weekBar, C.weekEdge, 4);
  ctx.fillStyle = C.white;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = font(800, 42);
  ctx.fillText(label, CONTENT_CX, 240 + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const BOX = 118;
  const leftBoxX = 268;
  const rightBoxX = W - 40 - BOX;
  const homeBar = { x: 402, w: 490, h: 66 };
  const awayBar = { x: 548, w: 490, h: 66 };

  let y = TOP;
  for (const m of input.matches) {
    const home = input.teams.get(m.homeTeamId);
    const away = input.teams.get(m.awayTeamId);
    await drawTeamBox(ctx, home, leftBoxX, y, BOX);
    await drawTeamBox(ctx, away, rightBoxX, y, BOX);

    roundRect(ctx, homeBar.x, y, homeBar.w, homeBar.h, 10, C.homeBar, C.homeEdge, 3);
    roundRect(ctx, awayBar.x, y + 74, awayBar.w, awayBar.h, 10, C.awayBar, C.awayEdge, 3);

    ctx.fillStyle = C.white;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const hName = fitText(ctx, home?.name ?? `#${m.homeTeamId}`, homeBar.w - 40, 800, 34, 22);
    ctx.fillText(hName, homeBar.x + homeBar.w / 2, y + homeBar.h / 2 + 2);
    const aName = fitText(ctx, away?.name ?? `#${m.awayTeamId}`, awayBar.w - 40, 800, 34, 22);
    ctx.fillText(aName, awayBar.x + awayBar.w / 2, y + 74 + awayBar.h / 2 + 2);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    y += PITCH;
  }

  for (const id of input.byes) {
    const team = input.teams.get(id);
    roundRect(ctx, leftBoxX, y, W - 40 - leftBoxX, BYE_H, 10, C.rowBar, C.boxEdge, 2);
    await drawTeamBox(ctx, team, leftBoxX + 8, y + 8, BYE_H - 16, C.white, undefined);
    ctx.fillStyle = C.muted;
    ctx.textBaseline = "middle";
    const t = fitText(ctx, `${team?.name ?? `#${id}`}  ·  BAY`, W - 40 - leftBoxX - BYE_H - 40, 800, 28, 20);
    ctx.fillText(t, leftBoxX + BYE_H + 12, y + BYE_H / 2 + 2);
    ctx.textBaseline = "alphabetic";
    y += BYE_H + 16;
  }

  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Puan tablosu

export interface StandingsImageInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly playedRounds: number;
  readonly totalRounds: number;
  readonly rows: readonly StandingRow[];
  readonly teams: ImageTeamMap;
}

/** Puan tablosu: NO · TAKIM ADI · OM · AV · PN (şablondaki sütunlar). */
export async function renderStandingsImage(input: StandingsImageInput): Promise<Buffer> {
  ensureFonts();
  const TOP = 320;
  const PITCH = 82;
  const ROW_H = 62;
  const H = TOP + input.rows.length * PITCH + 380;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await frame(ctx, H, "PUAN TABLOSU", input.seasonNumber);

  const tableX = 290;
  const tableW = W - 40 - tableX;
  const colNo = tableX + 45;
  const logoX = tableX + 105;
  const nameX = logoX + 62 + 22;
  const colOM = W - 40 - 250;
  const colAV = W - 40 - 150;
  const colPN = W - 40 - 50;
  const nameMax = colOM - 60 - nameX;

  // Başlık barı
  roundRect(ctx, tableX, 215, tableW, 60, 8, C.headerBar);
  ctx.fillStyle = C.text;
  ctx.font = font(800, 30);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText("NO", colNo, 245 + 2);
  ctx.textAlign = "left";
  ctx.fillText("TAKIM ADI", nameX, 245 + 2);
  ctx.textAlign = "center";
  ctx.fillText("OM", colOM, 245 + 2);
  ctx.fillText("AV", colAV, 245 + 2);
  ctx.fillText("PN", colPN, 245 + 2);

  let y = TOP;
  for (const [i, row] of input.rows.entries()) {
    const team = input.teams.get(row.teamId);
    roundRect(ctx, tableX, y, tableW, ROW_H, 6, C.rowBar);
    // Sıra
    ctx.fillStyle = C.text;
    ctx.font = font(800, 34);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), colNo, y + ROW_H / 2 + 2);
    // Logo hücresi (şablondaki pembe kare)
    await drawTeamBox(ctx, team, logoX, y + 3, ROW_H - 6, C.logoCell, undefined);
    // Takım adı
    ctx.fillStyle = C.text;
    ctx.textAlign = "left";
    const name = fitText(ctx, team?.name ?? `#${row.teamId}`, nameMax, 800, 32, 20);
    ctx.fillText(name, nameX, y + ROW_H / 2 + 2);
    // Sayılar
    ctx.textAlign = "center";
    ctx.font = font(700, 32);
    ctx.fillText(String(row.played), colOM, y + ROW_H / 2 + 2);
    const gd = row.goalDiff > 0 ? `+${row.goalDiff}` : String(row.goalDiff);
    ctx.fillText(gd, colAV, y + ROW_H / 2 + 2);
    ctx.font = font(800, 34);
    ctx.fillText(String(row.points), colPN, y + ROW_H / 2 + 2);
    y += PITCH;
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  return canvas.toBuffer("image/png");
}
