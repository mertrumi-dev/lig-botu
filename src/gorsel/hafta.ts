// Hafta ayracı (kullanıcı isteği 2026-09-27: "1. hafta bitince 2. hafta gif'i atılacak, 2. haftanın fikstürü, sonuçları vb. ondan
// sonra gelecek … bir ayraç gelecek yoksa çok karışık olur"): lig kanallarına her haftanın ilk mesajı olarak atılan hareketli GIF.
//   solda parlayan logo, kırmızı dikey çizgi, "1. LİG · #SEZON1" etiketi, büyük "2. HAFTA"; yazının üstünden ışık geçer,
//   alttaki kırmızı çizgide ışık kayar, sağda eğik kırmızı şeritler.
// Sunucuda ffmpeg yok: kareler canvas ile çizilir, GIF saf JS (gifenc) ile kodlanır. Tüm karelere tek palet (titreme olmaz, dosya
// küçük kalır). Aynı hafta/lig için sonuç bellekte tutulur. Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import gifenc from "gifenc"; // CommonJS paket: varsayılan içe aktarma

import { C, brandLogo, ensureFonts, font, upper } from "./tyl.ts";

const { GIFEncoder, applyPalette, quantize } = gifenc;

const W = 1200;
const H = 320;
const FRAMES = 24;
const DELAY_MS = 70;

export interface WeekDividerInput {
  readonly round: number;
  readonly leagueName: string;
  readonly seasonNumber: number | null;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));

function strip(ctx: SKRSContext2D, x0: number, w: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.lineTo(x0 + w, 0);
  ctx.lineTo(x0 + w - 110, H);
  ctx.lineTo(x0 - 110, H);
  ctx.closePath();
  ctx.fill();
}

/** Tek kare; `t` 0..1 döngü içindeki konum. */
async function frame(input: WeekDividerInput, t: number): Promise<SKRSContext2D> {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(150, H / 2, 10, 150, H / 2, 380);
  glow.addColorStop(0, "rgba(208, 18, 27, 0.32)");
  glow.addColorStop(1, "rgba(208, 18, 27, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
  ctx.lineWidth = 2;
  for (let k = -H; k < W + H; k += 40) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k - H, H);
    ctx.stroke();
  }
  strip(ctx, W - 150, 22, C.redDark);
  strip(ctx, W - 112, 50, C.red);
  strip(ctx, W - 46, 12, C.redDark);

  // logo (hafif nabız gibi parlama)
  const logo = await brandLogo();
  let textX = 70;
  if (logo) {
    const lh = 220;
    const lw = (logo.width * lh) / logo.height;
    ctx.save();
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 24 + 18 * Math.sin(t * Math.PI * 2) ** 2;
    ctx.drawImage(logo, 150 - lw / 2, (H - lh) / 2, lw, lh);
    ctx.restore();
    ctx.fillStyle = C.red;
    ctx.fillRect(300, 64, 6, H - 128);
    textX = 336;
  }

  // yazılar
  const kicker = [upper(input.leagueName), input.seasonNumber !== null ? `#SEZON${input.seasonNumber}` : null].filter(Boolean).join("  ·  ");
  ctx.textBaseline = "alphabetic";
  ctx.font = font(700, 34);
  ctx.fillStyle = C.red;
  ctx.fillText(kicker, textX + 4, 108);
  const big = `${input.round}. HAFTA`;
  let px = 170;
  ctx.font = font(900, px);
  const maxW = W - 190 - textX;
  while (px > 80 && ctx.measureText(big).width > maxW) ctx.font = font(900, (px -= 6));
  ctx.fillStyle = C.white;
  ctx.fillText(big, textX, 256);

  // yazının üstünden geçen ışık (döngünün ilk yarısı)
  const sweep = clamp(t / 0.55);
  if (sweep > 0 && sweep < 1) {
    const bw = ctx.measureText(big).width;
    const bx = textX - 200 + sweep * (bw + 400);
    // yazıyı, ışık bandı dışında saydam bir gradyanla yeniden çiz: yalnız harflerin üstünde parlar
    const g = ctx.createLinearGradient(bx - 120, 0, bx + 120, 0);
    g.addColorStop(0, "rgba(255, 90, 96, 0)");
    g.addColorStop(0.5, "rgba(255, 90, 96, 0.9)");
    g.addColorStop(1, "rgba(255, 90, 96, 0)");
    ctx.fillStyle = g;
    ctx.fillText(big, textX, 256);
  }

  // alt kırmızı çizgi + kayan ışık
  ctx.fillStyle = C.red;
  ctx.fillRect(0, H - 8, W, 8);
  const lx = -300 + t * (W + 600);
  const lg = ctx.createLinearGradient(lx - 200, 0, lx + 200, 0);
  lg.addColorStop(0, "rgba(255, 255, 255, 0)");
  lg.addColorStop(0.5, "rgba(255, 220, 220, 0.95)");
  lg.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = lg;
  ctx.fillRect(lx - 200, H - 8, 400, 8);
  return ctx;
}

const cache = new Map<string, Buffer>();

/** "N. HAFTA" hareketli ayraç GIF'i (döngüsel). */
export async function renderWeekDividerGif(input: WeekDividerInput): Promise<Buffer> {
  const key = `${input.leagueName}|${input.seasonNumber}|${input.round}`;
  const hit = cache.get(key);
  if (hit) return hit;
  ensureFonts();
  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < FRAMES; i++) frames.push((await frame(input, i / FRAMES)).getImageData(0, 0, W, H).data);
  // Ortak palet: ışığın yazı üstünde olduğu kare + düz kare birlikte (tüm renkler temsil edilsin).
  const sample = new Uint8ClampedArray(W * H * 4 * 2);
  sample.set(frames[0]!, 0);
  sample.set(frames[Math.floor(FRAMES * 0.27)]!, W * H * 4);
  const palette = quantize(sample, 256);
  const gif = GIFEncoder();
  for (const data of frames) gif.writeFrame(applyPalette(data, palette), W, H, { palette, delay: DELAY_MS, repeat: 0 });
  gif.finish();
  const out = Buffer.from(gif.bytes());
  if (cache.size > 50) cache.clear();
  cache.set(key, out);
  return out;
}
