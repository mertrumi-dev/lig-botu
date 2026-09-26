// TYL görsel dili: tüm lig görselleri (fikstür, puan tablosu, krallık, haftanın oyuncusu/takımı, sonuç çizgisi) şablon dosyası
// kullanmadan buradaki ortak parçalarla koddan çizilir. Tek dış kaynaklar lig logosu (assets/brand/logo.png) ve Saira Condensed
// yazı tipidir (OFL, assets/fonts). Renk, başlık, panel ve alt bant tek yerden gelir; bir görseli değiştirmek diğerlerini bozmaz.
// Saf çizim: Discord'a ve veritabanına bağımlı değil.

import { GlobalFonts, createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------- Kaynaklar

const ASSETS = fileURLToPath(new URL("../../assets/", import.meta.url));
const FAMILY = "TYL Saira";
let fontsReady = false;
export function ensureFonts(): void {
  if (fontsReady) return;
  for (const w of ["Medium", "SemiBold", "Bold", "Black"]) GlobalFonts.registerFromPath(`${ASSETS}fonts/SairaCondensed-${w}.ttf`, FAMILY);
  fontsReady = true;
}

export type Weight = 500 | 600 | 700 | 900;
export const font = (weight: Weight, px: number) => `${weight} ${px}px "${FAMILY}"`;

const imageCache = new Map<string, Image | null>();
/** Diskteki resmi yükler (önbellekli); yoksa/okunamazsa null. */
export async function loadImageCached(path: string | null): Promise<Image | null> {
  if (!path || !existsSync(path)) return null;
  if (imageCache.has(path)) return imageCache.get(path)!;
  try {
    const img = await loadImage(path);
    imageCache.set(path, img);
    return img;
  } catch {
    imageCache.set(path, null);
    return null;
  }
}

/** Lig logosu (assets/brand/logo.png); yoksa null — görseller logosuz da çizilir. */
export function brandLogo(): Promise<Image | null> {
  return loadImageCached(`${ASSETS}brand/logo.png`);
}

// ---------------------------------------------------------------- Renkler

export const C = {
  bg: "#050505",
  panel: "#161618",
  panelHi: "#202023",
  line: "#2c2c30",
  red: "#d0121b",
  redDark: "#7d070c",
  redGlow: "rgba(208, 18, 27, 0.45)",
  white: "#ffffff",
  silver: "#c9c9cc",
  muted: "#8a8a90",
} as const;

// ---------------------------------------------------------------- Yazı

/** Metni sığdır: önce yazı boyutunu küçült (min'e kadar), yine sığmazsa … ile kes. Kullanılan fontu ayarlar. */
export function fitText(ctx: SKRSContext2D, text: string, maxWidth: number, weight: Weight, px: number, minPx: number): string {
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

/** Tek satır yazı; `align` yatay hizayı, `cy` dikey ortayı verir. Sığmazsa küçülür / kesilir. */
export function text(
  ctx: SKRSContext2D,
  s: string,
  x: number,
  cy: number,
  o: { max: number; weight: Weight; px: number; min?: number; color: string; align?: "left" | "center" | "right" },
): void {
  const fitted = fitText(ctx, s, o.max, o.weight, o.px, o.min ?? Math.round(o.px * 0.5));
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = "middle";
  ctx.fillText(fitted, x, cy);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] ?? "?";
  const b = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : (parts[0]?.[1] ?? "");
  return (a + b).toLocaleUpperCase("tr-TR");
}

export const upper = (s: string) => s.toLocaleUpperCase("tr-TR");

// ---------------------------------------------------------------- Şekiller

/** Köşeleri pahlı dikdörtgen (TYL panellerinin temel şekli). `c` pah boyu; `sides` hangi köşeler pahlı. */
export function chamfer(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, c: number, sides: "all" | "diag" = "all"): void {
  ctx.beginPath();
  if (sides === "diag") {
    // sol üst ve sağ alt pahlı: hareketli, "oyun arayüzü" görünümü
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + c);
  } else {
    ctx.moveTo(x + c, y);
    ctx.lineTo(x + w - c, y);
    ctx.lineTo(x + w, y + c);
    ctx.lineTo(x + w, y + h - c);
    ctx.lineTo(x + w - c, y + h);
    ctx.lineTo(x + c, y + h);
    ctx.lineTo(x, y + h - c);
    ctx.lineTo(x, y + c);
  }
  ctx.closePath();
}

/** Yatay altıgen hücre (sayı kutuları). */
export function hexCell(ctx: SKRSContext2D, x: number, y: number, w: number, h: number): void {
  const t = Math.min(h / 2, w / 5);
  ctx.beginPath();
  ctx.moveTo(x + t, y);
  ctx.lineTo(x + w - t, y);
  ctx.lineTo(x + w, y + h / 2);
  ctx.lineTo(x + w - t, y + h);
  ctx.lineTo(x + t, y + h);
  ctx.lineTo(x, y + h / 2);
  ctx.closePath();
}

/** Kalkan (sıra numarası rozeti). */
export function shield(ctx: SKRSContext2D, x: number, y: number, w: number, h: number): void {
  const tip = h * 0.2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - tip);
  ctx.lineTo(x + w / 2, y + h);
  ctx.lineTo(x, y + h - tip);
  ctx.closePath();
}

/** Sola yatık paralelkenar. */
export function slant(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, k: number): void {
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - k, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

/** Koyu, kırmızı çerçeveli panel (son çizilen yol). */
export function panel(ctx: SKRSContext2D, y: number, h: number, o: { hot?: boolean; stroke?: string; lineWidth?: number } = {}): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, o.hot ? "#3a0508" : C.panelHi);
  g.addColorStop(1, o.hot ? "#1c0204" : C.panel);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = o.lineWidth ?? 3;
  ctx.strokeStyle = o.stroke ?? C.red;
  ctx.stroke();
}

/** Resmi daireye "cover" kırpar (kısa kenar daireyi doldurur). */
export function circleImage(ctx: SKRSContext2D, img: Image, cx: number, cy: number, d: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.clip();
  const s = Math.max(d / img.width, d / img.height);
  ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s);
  ctx.restore();
}

/** Oyuncu yuvası: kırmızı halkalı daire; profil resmi yoksa baş harfler. */
export async function avatar(ctx: SKRSContext2D, path: string | null, name: string, cx: number, cy: number, d: number, ring = 6): Promise<void> {
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 + ring, 0, Math.PI * 2);
  ctx.fillStyle = C.red;
  ctx.fill();
  const img = await loadImageCached(path);
  if (img) {
    circleImage(ctx, img, cx, cy, d);
    return;
  }
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  const g = ctx.createLinearGradient(0, cy - d / 2, 0, cy + d / 2);
  g.addColorStop(0, "#2a2a2e");
  g.addColorStop(1, "#111113");
  ctx.fillStyle = g;
  ctx.fill();
  text(ctx, initials(name), cx, cy, { max: d * 0.8, weight: 900, px: Math.round(d * 0.42), color: C.white, align: "center" });
}

export function drawImageContain(ctx: SKRSContext2D, img: Image, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w / img.width, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

const BADGE_COLORS = ["#5865f2", "#eb459e", "#2ecc71", "#e67e22", "#1abc9c", "#3498db", "#9b59b6", "#f1c40f", "#16a085", "#e74c3c"];
function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) | 0;
  return h;
}

/** Takım logosu kutuya sığdırılır; dosya yoksa baş harf rozeti. */
export async function teamLogo(ctx: SKRSContext2D, team: { readonly name: string; readonly logoPath: string | null } | undefined, x: number, y: number, w: number, h: number): Promise<void> {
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
  text(ctx, initials(name), bx + size / 2, by + size / 2, { max: size * 0.9, weight: 900, px: Math.round(size * 0.44), color: C.white, align: "center" });
}

// ---------------------------------------------------------------- Zemin, başlık, alt bant

/** Siyah zemin + köşelerde kırmızı parıltı + ince çapraz doku + soluk logo filigranı. */
export async function background(ctx: SKRSContext2D, W: number, H: number, o: { watermark?: { cx: number; cy: number; h: number } } = {}): Promise<void> {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glowTop = ctx.createRadialGradient(0, 0, 0, 0, 0, W * 0.9);
  glowTop.addColorStop(0, "rgba(160, 10, 18, 0.35)");
  glowTop.addColorStop(1, "rgba(160, 10, 18, 0)");
  ctx.fillStyle = glowTop;
  ctx.fillRect(0, 0, W, H);
  const glowBottom = ctx.createRadialGradient(W, H, 0, W, H, W * 0.8);
  glowBottom.addColorStop(0, "rgba(160, 10, 18, 0.22)");
  glowBottom.addColorStop(1, "rgba(160, 10, 18, 0)");
  ctx.fillStyle = glowBottom;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.025)";
  ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();
  const logo = await brandLogo();
  if (logo) {
    const wm = o.watermark ?? { cx: W / 2, cy: H * 0.55, h: Math.min(W, H) * 0.8 };
    const lw = (logo.width * wm.h) / logo.height;
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.drawImage(logo, wm.cx - lw / 2, wm.cy - wm.h / 2, lw, wm.h);
    ctx.restore();
  }
}

export interface HeaderSpec {
  /** Büyük kırmızı üst satır (ör. "TYL") */
  readonly kicker: string;
  /** Gümüş ana başlık (ör. "FİKSTÜRÜ") */
  readonly title: string;
  /** Başlığın altındaki kırmızı etiket (ör. "1. LİG · 3. HAFTA"); boşsa yok */
  readonly chip?: string;
}

/** Üst başlık: solda logo, sağında kırmızı kicker + gümüş başlık + çizgi süsü + etiket. Başlığın bittiği y'yi döner. */
export async function header(ctx: SKRSContext2D, W: number, h: HeaderSpec, top = 40): Promise<number> {
  const logo = await brandLogo();
  const logoH = 230;
  let x = 50;
  if (logo) {
    const lw = (logo.width * logoH) / logo.height;
    ctx.save();
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 40;
    ctx.drawImage(logo, x, top, lw, logoH);
    ctx.restore();
    x += lw + 30;
  }
  const maxW = W - x - 50;
  // kicker: kırmızı, çok kalın
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
  ctx.shadowBlur = 12;
  text(ctx, h.kicker, x, top + 62, { max: maxW, weight: 900, px: 118, color: C.red });
  // başlık: gümüş degrade
  const fitted = fitText(ctx, h.title, maxW - 40, 700, 92, 48);
  const tw = ctx.measureText(fitted).width;
  const g = ctx.createLinearGradient(0, top + 120, 0, top + 190);
  g.addColorStop(0, "#f2f2f4");
  g.addColorStop(1, "#9d9da3");
  ctx.fillStyle = g;
  ctx.textBaseline = "middle";
  ctx.fillText(fitted, x, top + 158);
  ctx.textBaseline = "alphabetic";
  ctx.restore();
  // başlığın sağında ve altında çizgi süsü
  const lineY = top + 205;
  ctx.strokeStyle = C.red;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x, lineY);
  ctx.lineTo(x + tw, lineY);
  ctx.stroke();
  const ax = Math.min(x + tw + 30, W - 160);
  ctx.beginPath();
  ctx.moveTo(ax, top + 190);
  ctx.lineTo(ax + 40, top + 140);
  ctx.lineTo(W - 50, top + 140);
  ctx.stroke();
  ctx.strokeStyle = C.muted;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(ax + 20, top + 200);
  ctx.lineTo(ax + 60, top + 158);
  ctx.lineTo(W - 50, top + 158);
  ctx.stroke();
  if (h.chip) {
    ctx.font = font(700, 34);
    const cw = Math.min(ctx.measureText(h.chip).width + 56, maxW);
    slant(ctx, x, top + 222, cw, 50, 14);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, h.chip, x + cw / 2, top + 248, { max: cw - 40, weight: 700, px: 34, color: C.white, align: "center" });
  }
  return top + 290;
}

/** Ortadaki kırmızı ok + gümüş eğik çizgiler (TYL süsü); yanlarda ince kırmızı çizgi. */
export function ornament(ctx: SKRSContext2D, W: number, cy: number, scale = 1): void {
  const cx = W / 2;
  const s = scale;
  ctx.strokeStyle = C.redDark;
  ctx.lineWidth = 3 * s;
  ctx.beginPath();
  ctx.moveTo(40 * s, cy);
  ctx.lineTo(cx - 190 * s, cy);
  ctx.moveTo(cx + 190 * s, cy);
  ctx.lineTo(W - 40 * s, cy);
  ctx.stroke();
  // gümüş eğik çizgiler
  ctx.fillStyle = "#5a5a60";
  for (const side of [-1, 1]) {
    for (const off of [150, 115]) {
      const x0 = cx + side * off * s;
      ctx.beginPath();
      ctx.moveTo(x0, cy + 16 * s);
      ctx.lineTo(x0 + side * 14 * s, cy + 16 * s);
      ctx.lineTo(x0 + side * 34 * s, cy - 16 * s);
      ctx.lineTo(x0 + side * 20 * s, cy - 16 * s);
      ctx.closePath();
      ctx.fill();
    }
  }
  // kırmızı ok (aşağı bakan V)
  ctx.fillStyle = C.red;
  ctx.beginPath();
  ctx.moveTo(cx - 80 * s, cy - 16 * s);
  ctx.lineTo(cx - 40 * s, cy - 16 * s);
  ctx.lineTo(cx, cy + 6 * s);
  ctx.lineTo(cx + 40 * s, cy - 16 * s);
  ctx.lineTo(cx + 80 * s, cy - 16 * s);
  ctx.lineTo(cx, cy + 22 * s);
  ctx.closePath();
  ctx.fill();
}

/** Alt bant: süs + solda metin (lig adı), sağda #sezonN. */
export function footer(ctx: SKRSContext2D, W: number, H: number, left: string, seasonNumber: number | null): void {
  const cy = H - 70;
  ornament(ctx, W, cy);
  if (left) text(ctx, upper(left), 50, cy + 42, { max: W / 2 - 260, weight: 700, px: 30, color: C.muted });
  if (seasonNumber !== null) text(ctx, `#sezon${seasonNumber}`, W - 50, cy + 42, { max: W / 2 - 260, weight: 700, px: 30, color: C.muted, align: "right" });
}

// ---------------------------------------------------------------- Sonuç çizgisi

let dividerPng: Buffer | null = null;
/** Maç sonuçları kanalındaki mesajın altına eklenen ayraç (TYL süsü). Bir kez çizilir, bellekte tutulur. */
export function renderDivider(): Buffer {
  if (dividerPng) return dividerPng;
  const w = 1600;
  const h = 120;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ornament(ctx, w, h / 2, 1.6);
  dividerPng = canvas.toBuffer("image/png");
  return dividerPng;
}
