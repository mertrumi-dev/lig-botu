// Demo senaryosunun kendi görselleri: takım logoları (arma) ve sahte maç ekran görüntüleri (skor tabelası).
// Gerçek akışta bunları kullanıcılar yükler; demoda bot üretir. Saf çizim + dosyaya yazma.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { C, chamfer, ensureFonts, fitText, font, hexCell, text, upper } from "../gorsel/tyl.ts";

export type CrestShape = "shield" | "circle" | "hex" | "diamond";

export interface DemoTeamSpec {
  readonly name: string;
  /** Armadaki kısa yazı (2-3 harf) */
  readonly short: string;
  readonly primary: string;
  readonly secondary: string;
  readonly shape: CrestShape;
  /** Armanın üstündeki yıldız sayısı (0-3) */
  readonly stars: number;
}

/** Demo takımları: gerçekçi adlar, her birine ayrı renk ve arma biçimi. */
export const DEMO_TEAMS: readonly DemoTeamSpec[] = [
  { name: "Karadeniz Fırtınası", short: "KF", primary: "#7a1420", secondary: "#2b86c5", shape: "shield", stars: 1 },
  { name: "Ege Kartalları", short: "EK", primary: "#0f5c3a", secondary: "#e8e8e8", shape: "circle", stars: 0 },
  { name: "Anadolu Kurtları", short: "AK", primary: "#1c1c1f", secondary: "#e2b340", shape: "hex", stars: 2 },
  { name: "Boğaziçi Şahinleri", short: "BŞ", primary: "#12337a", secondary: "#f2c230", shape: "diamond", stars: 0 },
  { name: "Toros Aslanları", short: "TA", primary: "#b8420e", secondary: "#1a1a1a", shape: "shield", stars: 0 },
  { name: "Marmara Yunusları", short: "MY", primary: "#0b6f8a", secondary: "#f4f4f4", shape: "circle", stars: 1 },
  { name: "Kapadokya Atlıları", short: "KA", primary: "#5b2a86", secondary: "#e0e0e0", shape: "hex", stars: 0 },
  { name: "Başkent Yıldızları", short: "BY", primary: "#c0121b", secondary: "#ffffff", shape: "diamond", stars: 3 },
];

function crestPath(ctx: SKRSContext2D, shape: CrestShape, x: number, y: number, w: number, h: number): void {
  if (shape === "circle") {
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2);
    ctx.closePath();
  } else if (shape === "hex") {
    hexCell(ctx, x, y + h * 0.08, w, h * 0.84);
  } else if (shape === "diamond") {
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x, y + h / 2);
    ctx.closePath();
  } else {
    // arma kalkanı: düz üst, yuvarlak yanlar, sivri alt
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h * 0.5);
    ctx.quadraticCurveTo(x + w, y + h * 0.82, x + w / 2, y + h);
    ctx.quadraticCurveTo(x, y + h * 0.82, x, y + h * 0.5);
    ctx.closePath();
  }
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

/** 256×256 şeffaf PNG arma (rol ikonu / emoji sınırlarının altında kalır). */
export function renderTeamCrest(spec: DemoTeamSpec, size = 256): Buffer {
  ensureFonts();
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const pad = size * 0.06;
  const top = spec.stars > 0 ? size * 0.12 : pad;
  const x = pad;
  const w = size - pad * 2;
  const h = size - top - pad;

  // dış çerçeve (ikincil renk) + ince beyaz kontur
  crestPath(ctx, spec.shape, x, top, w, h);
  ctx.fillStyle = spec.secondary;
  ctx.fill();
  ctx.lineWidth = size * 0.02;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.stroke();

  // iç alan (ana renk, parlak üst)
  const inset = size * 0.05;
  crestPath(ctx, spec.shape, x + inset, top + inset, w - inset * 2, h - inset * 2);
  const g = ctx.createLinearGradient(0, top, 0, top + h);
  g.addColorStop(0, lighten(spec.primary, 0.25));
  g.addColorStop(1, spec.primary);
  ctx.fillStyle = g;
  ctx.fill();

  // çapraz şerit (iç alana kırpılı)
  ctx.save();
  ctx.clip();
  ctx.fillStyle = withAlpha(spec.secondary, 0.28);
  ctx.beginPath();
  ctx.moveTo(x, top + h * 0.78);
  ctx.lineTo(x + w, top + h * 0.22);
  ctx.lineTo(x + w, top + h * 0.42);
  ctx.lineTo(x, top + h * 0.98);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // kısa ad
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
  ctx.shadowBlur = size * 0.04;
  const fitted = fitText(ctx, upper(spec.short), w * 0.7, 900, Math.round(size * 0.36), Math.round(size * 0.2));
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(fitted, size / 2, top + h * (spec.shape === "shield" ? 0.46 : 0.52));
  ctx.restore();

  for (let i = 0; i < spec.stars; i++) {
    const cx = size / 2 + (i - (spec.stars - 1) / 2) * size * 0.1;
    star(ctx, cx, size * 0.06, size * 0.045);
    ctx.fillStyle = "#f2c230";
    ctx.fill();
  }
  return canvas.toBuffer("image/png");
}

function lighten(hex: string, k: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.min(255, Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * k));
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}

function withAlpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// ---------------------------------------------------------------- Sahte maç ekran görüntüsü

export interface ScreenshotInput {
  readonly home: string;
  readonly away: string;
  readonly homeScore: number;
  readonly awayScore: number;
  /** "1. YARI" / "2. YARI" / "RUSH" … */
  readonly label: string;
  readonly homeColor?: string;
  readonly awayColor?: string;
}

/** Oyun sonu skor tabelasına benzeyen 960×540 ekran görüntüsü (yeşil saha + üstte skor şeridi). */
export function renderFakeScreenshot(input: ScreenshotInput): Buffer {
  ensureFonts();
  const W = 960;
  const H = 540;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  // saha
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 === 0 ? "#2f7d32" : "#2a7230";
    ctx.fillRect((i * W) / 12, 0, W / 12 + 1, H);
  }
  ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
  ctx.lineWidth = 4;
  ctx.strokeRect(40, 90, W - 80, H - 130);
  ctx.beginPath();
  ctx.moveTo(W / 2, 90);
  ctx.lineTo(W / 2, H - 40);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, (H + 50) / 2, 60, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeRect(40, H / 2 - 50, 60, 140);
  ctx.strokeRect(W - 100, H / 2 - 50, 60, 140);
  // skor şeridi
  ctx.fillStyle = "rgba(10, 10, 12, 0.88)";
  ctx.fillRect(0, 0, W, 76);
  chamfer(ctx, W / 2 - 90, 8, 180, 60, 10);
  ctx.fillStyle = "#111114";
  ctx.fill();
  ctx.strokeStyle = C.red;
  ctx.lineWidth = 3;
  ctx.stroke();
  text(ctx, `${input.homeScore} - ${input.awayScore}`, W / 2, 39, { max: 160, weight: 900, px: 46, color: C.white, align: "center" });
  ctx.fillStyle = input.homeColor ?? "#d0121b";
  ctx.fillRect(24, 22, 14, 34);
  ctx.fillStyle = input.awayColor ?? "#1f6fe0";
  ctx.fillRect(W - 38, 22, 14, 34);
  text(ctx, upper(input.home), 50, 39, { max: W / 2 - 160, weight: 700, px: 30, min: 16, color: C.white });
  text(ctx, upper(input.away), W - 50, 39, { max: W / 2 - 160, weight: 700, px: 30, min: 16, color: C.white, align: "right" });
  // alt etiket
  ctx.fillStyle = "rgba(10, 10, 12, 0.8)";
  ctx.fillRect(W / 2 - 110, H - 34, 220, 30);
  ctx.font = font(700, 22);
  text(ctx, input.label, W / 2, H - 19, { max: 200, weight: 700, px: 22, color: C.silver, align: "center" });
  return canvas.toBuffer("image/png");
}

/** Görseli `data/uploads/<subdir>/<name>` altına yazar; veritabanına yazılacak göreli yolu döner. */
export function saveDemoFile(dataDir: string, subdir: string, name: string, png: Buffer): string {
  const dir = join(dataDir, "uploads", subdir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), png);
  return `uploads/${subdir}/${name}`;
}
