// Fikstür ve puan tablosu görselleri: kullanıcının elle hazırladığı şablonların (assets/brand/*.jpg) ÜZERİNE
// yalnızca takım logoları, takım adları, sayılar ve hafta etiketi yazılır. Şablonun kendisi değiştirilmez;
// yalnızca alt köşedeki "#sezon14" yazısı kırmızıyla kapatılıp güncel sezon yazılır.
// Koordinatlar bu şablon dosyalarına (2036×3463 / 2039×3456) göre piksel ölçümüdür; şablon değişirse yeniden ölçülür.
// Saf çizim: Discord'a ve veritabanına bağımlı değil. Yazı tipi: Quicksand (OFL), şablondaki yazıyla aynı aile.
// Ortak parçalar (şablon yükleme, yazı sığdırma, sezon etiketi) dışa açıktır; istatistik görselleri (istatistik/image.ts) de kullanır.

import { GlobalFonts, createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Match } from "../db/matches.ts";
import type { StandingRow } from "./standings.ts";

// ---------------------------------------------------------------- Kaynaklar

const ASSETS = fileURLToPath(new URL("../../assets/", import.meta.url));
let fontsReady = false;
export function ensureFonts(): void {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(`${ASSETS}fonts/Quicksand-Bold.ttf`, "Quicksand");
  GlobalFonts.registerFromPath(`${ASSETS}fonts/Quicksand-Medium.ttf`, "Quicksand");
  fontsReady = true;
}
export const font = (weight: 500 | 700, px: number) => `${weight} ${px}px Quicksand`;

const templateCache = new Map<string, Image>();
export async function template(file: string): Promise<Image> {
  const cached = templateCache.get(file);
  if (cached) return cached;
  const path = `${ASSETS}brand/${file}`;
  if (!existsSync(path)) throw new Error(`Şablon bulunamadı: assets/brand/${file}`);
  const img = await loadImage(path);
  templateCache.set(file, img);
  return img;
}

const logoCache = new Map<string, Image | null>();
/** Diskteki resmi yükler (önbellekli); yoksa/okunamazsa null. */
export async function loadImageCached(path: string | null): Promise<Image | null> {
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

export interface ImageTeam {
  readonly id: number;
  readonly name: string;
  /** Diskteki tam yol; yoksa/okunamazsa baş harf rozeti çizilir. */
  readonly logoPath: string | null;
}
export type ImageTeamMap = ReadonlyMap<number, ImageTeam>;

// ---------------------------------------------------------------- Şablon ölçüleri (piksel)

const STANDINGS = {
  file: "puan-sablon.jpg",
  /** 16 satırın y aralıkları (gri barlar) */
  rows: [
    [556, 666], [702, 812], [845, 955], [989, 1099], [1136, 1246], [1282, 1392], [1428, 1538], [1576, 1685],
    [1719, 1829], [1867, 1976], [2013, 2123], [2160, 2269], [2306, 2416], [2452, 2563], [2599, 2709], [2742, 2853],
  ] as ReadonlyArray<readonly [number, number]>,
  logoCell: { x: 678, w: 116 },
  nameX: 857,
  omCx: 1585,
  avCx: 1725,
  pnCx: 1880,
} as const;

const FIXTURE = {
  file: "fikstur-sablon.jpg",
  /** 8 maç yuvasının kırmızı bar üst y'si; diğer parçalar buna göre */
  slotTop: [554, 827, 1099, 1372, 1645, 1916, 2190, 2461] as readonly number[],
  redBar: { x: 696, w: 836, h: 97 },
  greyBar: { x: 948, w: 818, dy: 126, h: 80 },
  box: { dy: 10, h: 196, leftX: 471, rightX: 1807, w: 194 },
  weekLabel: { cx: 1248, cy: 383 },
} as const;

/** Alt köşedeki "#sezon14": beyaz yazı, kırmızı zemin. Kapatılıp güncel sezon yazılır. */
const SEASON_TAG = { cover: { x: 1560, y: 3342, w: 476, h: 82 }, right: 1943, baseline: 3407, capHeight: 52, bg: "#b80000" } as const;

export const TEXT = "#111111";
export const WHITE = "#ffffff";

// ---------------------------------------------------------------- Ortak çizimler

/** Metni sığdır: önce yazı boyutunu küçült (min'e kadar), yine sığmazsa … ile kes. Kullanılan fontu ayarlar. */
export function fitText(ctx: SKRSContext2D, text: string, maxWidth: number, weight: 500 | 700, px: number, minPx: number): string {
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

export function drawImageContain(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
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

/** Şablondaki logo yuvasına logo; dosya yoksa baş harf rozeti. */
export async function drawTeamLogo(ctx: SKRSContext2D, team: ImageTeam | undefined, x: number, y: number, w: number, h: number): Promise<void> {
  const img = await loadImageCached(team?.logoPath ?? null);
  const pad = Math.round(Math.min(w, h) * 0.08);
  if (img) {
    drawImageContain(ctx, img, x + pad, y + pad, w - pad * 2, h - pad * 2);
    return;
  }
  const name = team?.name ?? "?";
  const size = Math.min(w, h) - pad * 2;
  const bx = x + (w - size) / 2;
  const by = y + (h - size) / 2;
  ctx.beginPath();
  ctx.roundRect(bx, by, size, size, Math.round(size * 0.18));
  ctx.fillStyle = BADGE_COLORS[Math.abs(hash(name)) % BADGE_COLORS.length]!;
  ctx.fill();
  ctx.fillStyle = WHITE;
  ctx.font = font(700, Math.round(size * 0.4));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initials(name), bx + size / 2, by + size / 2 + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

export interface SeasonTagSpec {
  readonly cover: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly right: number;
  readonly baseline: number;
  readonly capHeight: number;
  readonly bg: string;
}

/** "#sezon14" yerine güncel sezon: aynı yer, aynı yazı boyu (rakam yüksekliği şablondan ölçüldü). */
function drawSeasonTag(ctx: SKRSContext2D, seasonNumber: number): void {
  drawSeasonTagAt(ctx, seasonNumber, SEASON_TAG);
}

export function drawSeasonTagAt(ctx: SKRSContext2D, seasonNumber: number, t: SeasonTagSpec): void {
  ctx.fillStyle = t.bg;
  ctx.fillRect(t.cover.x, t.cover.y, t.cover.w, t.cover.h);
  // Rakam yüksekliği capHeight olacak şekilde yazı boyunu kalibre et
  let px = 70;
  ctx.font = font(700, px);
  const asc = ctx.measureText("0").actualBoundingBoxAscent;
  if (asc > 0) px = Math.round((px * t.capHeight) / asc);
  ctx.font = font(700, px);
  ctx.fillStyle = WHITE;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`#sezon${seasonNumber}`, t.right, t.baseline);
  ctx.textAlign = "left";
}

export function centeredText(ctx: SKRSContext2D, text: string, cx: number, cy: number, maxWidth: number, weight: 500 | 700, px: number, minPx: number, color: string): void {
  const s = fitText(ctx, text, maxWidth, weight, px, minPx);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(s, cx, cy + 2);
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

/** Şablon kapasitesi: 8 maç yuvası. */
export const FIXTURE_SLOTS = FIXTURE.slotTop.length;
/** Şablon kapasitesi: 16 satır. */
export const STANDINGS_ROWS = STANDINGS.rows.length;

/** Haftanın fikstürü: şablon + hafta etiketi + her maç için logolar ve adlar. Skor yazılmaz. Fazla maç sığmaz (ilk 8). */
export async function renderWeekImage(input: WeekImageInput): Promise<Buffer> {
  ensureFonts();
  const tpl = await template(FIXTURE.file);
  const canvas = createCanvas(tpl.width, tpl.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(tpl, 0, 0);

  centeredText(ctx, `${input.round}. HAFTA`, FIXTURE.weekLabel.cx, FIXTURE.weekLabel.cy, 640, 700, 84, 48, WHITE);

  const slots = FIXTURE.slotTop;
  const shown = input.matches.slice(0, slots.length);
  for (const [i, m] of shown.entries()) {
    const top = slots[i]!;
    const home = input.teams.get(m.homeTeamId);
    const away = input.teams.get(m.awayTeamId);
    await drawTeamLogo(ctx, home, FIXTURE.box.leftX, top + FIXTURE.box.dy, FIXTURE.box.w, FIXTURE.box.h);
    await drawTeamLogo(ctx, away, FIXTURE.box.rightX, top + FIXTURE.box.dy, FIXTURE.box.w, FIXTURE.box.h);
    const r = FIXTURE.redBar;
    centeredText(ctx, home?.name ?? `#${m.homeTeamId}`, r.x + r.w / 2, top + r.h / 2, r.w - 60, 700, 58, 30, WHITE);
    const g = FIXTURE.greyBar;
    centeredText(ctx, away?.name ?? `#${m.awayTeamId}`, g.x + g.w / 2, top + g.dy + g.h / 2, g.w - 60, 700, 50, 28, WHITE);
  }

  // Bay: boş yuva kaldıysa kırmızı barına yazılır (16 takımlı ligde bay ve boş yuva olmaz).
  let slot = shown.length;
  for (const id of input.byes) {
    if (slot >= slots.length) break;
    const top = slots[slot]!;
    const team = input.teams.get(id);
    await drawTeamLogo(ctx, team, FIXTURE.box.leftX, top + FIXTURE.box.dy, FIXTURE.box.w, FIXTURE.box.h);
    const r = FIXTURE.redBar;
    centeredText(ctx, `${team?.name ?? `#${id}`}  ·  BAY`, r.x + r.w / 2, top + r.h / 2, r.w - 60, 700, 54, 28, WHITE);
    slot += 1;
  }

  drawSeasonTag(ctx, input.seasonNumber);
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

/** Puan tablosu: şablon + her satır için logo, ad, OM, AV, PN. Fazla satır sığmaz (ilk 16). */
export async function renderStandingsImage(input: StandingsImageInput): Promise<Buffer> {
  ensureFonts();
  const tpl = await template(STANDINGS.file);
  const canvas = createCanvas(tpl.width, tpl.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(tpl, 0, 0);

  const nameMax = STANDINGS.omCx - 70 - STANDINGS.nameX;
  for (const [i, row] of input.rows.slice(0, STANDINGS.rows.length).entries()) {
    const [y0, y1] = STANDINGS.rows[i]!;
    const h = y1 - y0;
    const cy = y0 + h / 2;
    const team = input.teams.get(row.teamId);
    await drawTeamLogo(ctx, team, STANDINGS.logoCell.x, y0, STANDINGS.logoCell.w, h);

    const name = fitText(ctx, team?.name ?? `#${row.teamId}`, nameMax, 700, 54, 30);
    ctx.fillStyle = TEXT;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(name, STANDINGS.nameX, cy + 2);

    const gd = row.goalDiff > 0 ? `+${row.goalDiff}` : String(row.goalDiff);
    centeredText(ctx, String(row.played), STANDINGS.omCx, cy, 120, 700, 52, 40, TEXT);
    centeredText(ctx, gd, STANDINGS.avCx, cy, 120, 700, 52, 40, TEXT);
    centeredText(ctx, String(row.points), STANDINGS.pnCx, cy, 120, 700, 54, 40, TEXT);
  }

  drawSeasonTag(ctx, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
