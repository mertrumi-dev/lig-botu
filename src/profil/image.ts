// Oyuncu ve takım profili görselleri — Maçkolik sayfa düzenine benzer (kullanıcı isteği 2026-09-26: "birebir aynı değil, benzer"):
//   üstte koyu şerit, beyaz başlık kartı (fotoğraf/logo, ad, bilgi satırları "Etiket : Değer", sağda piyasa değeri kutusu),
//   altında başlık şeritli kutular: sezon istatistik kutucukları, tablolar (sezon bazında, maçları, kadro…), iki sütunlu kutular.
//   Maçkolik'te olmayan tek ek: ELO / Ranked (ortak puan) kutusu.
// Yükseklik içeriğe göre uzar: önce uzun bir tuvale çizilir, sonra kullanılan kısım kesilir. Saf çizim (veri → PNG).

import { GlobalFonts, createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import { formatValue, valueBreakdown } from "../deger/value.ts";
import { LEVEL_THRESHOLDS, MODES, levelFor } from "../elo/rating.ts";
import { brandLogo, loadImageCached, teamLogo } from "../gorsel/tyl.ts";
import { POSITIONS } from "../kayit/positions.ts";
import { formatTime } from "../saat/time.ts";
import type { PlayerProfile, ResultLetter, TeamMatchLine, TeamProfile } from "./data.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";

// ---------------------------------------------------------------- Stil

const FONT_DIR = fileURLToPath(new URL("../../assets/fonts/", import.meta.url));
const FAMILY = "TYL Barlow";
let fontsReady = false;
function ensureFonts(): void {
  if (fontsReady) return;
  for (const w of ["Regular", "Medium", "SemiBold", "Bold", "ExtraBold"]) GlobalFonts.registerFromPath(`${FONT_DIR}Barlow-${w}.ttf`, FAMILY);
  fontsReady = true;
}
type Weight = 400 | 500 | 600 | 700 | 800;
const f = (w: Weight, px: number) => `${w} ${px}px "${FAMILY}"`;

const K = {
  page: "#eceef2",
  card: "#ffffff",
  bar: "#15171b",
  barText: "#ffffff",
  head: "#2a2e35",
  headText: "#ffffff",
  ink: "#1b1d22",
  sub: "#6b7280",
  line: "#e3e6eb",
  zebra: "#f6f7f9",
  red: "#c8102e",
  win: "#1f9d55",
  draw: "#e0a800",
  loss: "#d63333",
  tile: "#f3f4f7",
} as const;

const W = 1400;
const PAD = 30;
const INNER = W - PAD * 2;
const MAX_H = 9000;

const RESULT_COLOR: Record<ResultLetter, string> = { G: K.win, B: K.draw, M: K.loss };

function fit(ctx: SKRSContext2D, s: string, max: number, w: Weight, px: number, min = Math.round(px * 0.6)): string {
  let size = px;
  ctx.font = f(w, size);
  while (ctx.measureText(s).width > max && size > min) {
    size -= 1;
    ctx.font = f(w, size);
  }
  if (ctx.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function txt(ctx: SKRSContext2D, s: string, x: number, cy: number, o: { max: number; w: Weight; px: number; color: string; align?: "left" | "center" | "right"; min?: number }): void {
  const v = fit(ctx, s, o.max, o.w, o.px, o.min);
  ctx.fillStyle = o.color;
  ctx.textAlign = o.align ?? "left";
  ctx.textBaseline = "middle";
  ctx.fillText(v, x, cy);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function rr(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number, fill: string): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function dateTR(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Istanbul" });
}

// ---------------------------------------------------------------- Parçalar

/** Üst koyu şerit: solda logo + "TYL", sağda sayfa adı. */
async function topBar(ctx: SKRSContext2D, right: string): Promise<number> {
  ctx.fillStyle = K.bar;
  ctx.fillRect(0, 0, W, 70);
  ctx.fillStyle = K.red;
  ctx.fillRect(0, 70, W, 4);
  const logo = await brandLogo();
  let x = PAD;
  if (logo) {
    const h = 52;
    const w = (logo.width * h) / logo.height;
    ctx.drawImage(logo, x, 9, w, h);
    x += w + 12;
  }
  txt(ctx, "TYL", x, 36, { max: 80, w: 800, px: 30, color: K.red });
  ctx.font = f(800, 30);
  x += ctx.measureText("TYL").width + 10;
  txt(ctx, "Türkiye Yüceler Ligi", x, 37, { max: 400, w: 500, px: 22, color: "#c9ccd2" });
  txt(ctx, right, W - PAD, 37, { max: 400, w: 600, px: 22, color: "#c9ccd2", align: "right" });
  return 74;
}

/** Başlıklı kutu: koyu başlık şeridi + beyaz gövde. Gövde çizimi `body(y)` ile yapılır, gövdenin bittiği y'yi döner. */
async function box(ctx: SKRSContext2D, x: number, y: number, w: number, title: string, body: (top: number) => Promise<number> | number, note?: string): Promise<number> {
  const headH = 46;
  // Gövde önce çizilir ki yüksekliği bilinsin; beyaz arka plan sonra "destination-over" ile ALTINA konur.
  // Bu yüzden sayfa tuvali şeffaf başlar, gri sayfa zemini en sonda crop() içinde eklenir.
  const bodyTop = y + headH;
  ctx.save();
  const end = await body(bodyTop + 14);
  ctx.restore();
  const bottom = end + 16;
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  rr(ctx, x, y, w, bottom - y, 12, K.card);
  ctx.restore();
  // başlık şeridi (üstte, köşeleri yuvarlak)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, headH, [12, 12, 0, 0]);
  ctx.fillStyle = K.head;
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = K.red;
  ctx.fillRect(x, y + headH - 3, 90, 3);
  txt(ctx, title, x + 20, y + headH / 2 + 1, { max: w - 40 - (note ? 300 : 0), w: 700, px: 23, color: K.headText });
  if (note) txt(ctx, note, x + w - 20, y + headH / 2 + 1, { max: 300, w: 500, px: 17, color: "#b8bcc4", align: "right" });
  return bottom;
}

/** Kutucuk satırı: büyük sayı + küçük etiket (Maçkolik "Sezon İstatistikleri" kutusu gibi). */
function tiles(ctx: SKRSContext2D, x: number, y: number, w: number, items: ReadonlyArray<{ value: string; label: string; color?: string }>, h = 104): number {
  const gap = 12;
  const tw = (w - gap * (items.length - 1)) / items.length;
  for (const [i, it] of items.entries()) {
    const tx = x + i * (tw + gap);
    rr(ctx, tx, y, tw, h, 10, K.tile);
    txt(ctx, it.value, tx + tw / 2, y + h * 0.42, { max: tw - 16, w: 800, px: 40, color: it.color ?? K.ink, align: "center" });
    txt(ctx, it.label, tx + tw / 2, y + h * 0.78, { max: tw - 12, w: 600, px: 17, color: K.sub, align: "center" });
  }
  return y + h;
}

interface Col {
  readonly label: string;
  /** Genişlik payı (oransal) */
  readonly flex: number;
  readonly align?: "left" | "center" | "right";
}
type Cell = string | { readonly text: string; readonly color?: string; readonly bold?: boolean; readonly badge?: string };

/** Maçkolik tablosu: gri başlık satırı, zebra satırlar. Boşsa tek satır açıklama. */
function table(ctx: SKRSContext2D, x: number, y: number, w: number, cols: readonly Col[], rows: ReadonlyArray<readonly Cell[]>, empty: string, opts: { totalRow?: readonly Cell[] } = {}): number {
  const rowH = 44;
  const total = cols.reduce((s, c) => s + c.flex, 0);
  const xs: number[] = [];
  let acc = x;
  for (const c of cols) {
    xs.push(acc);
    acc += (c.flex / total) * w;
  }
  const cw = (i: number) => (cols[i]!.flex / total) * w;
  // başlık
  rr(ctx, x, y, w, 38, 6, "#e7e9ee");
  for (const [i, c] of cols.entries()) {
    const ax = c.align === "right" ? xs[i]! + cw(i) - 12 : c.align === "center" ? xs[i]! + cw(i) / 2 : xs[i]! + 12;
    txt(ctx, c.label, ax, y + 20, { max: cw(i) - 16, w: 700, px: 17, color: K.sub, align: c.align ?? "left" });
  }
  let cy = y + 38;
  if (rows.length === 0) {
    txt(ctx, empty, x + 12, cy + rowH / 2, { max: w - 24, w: 500, px: 19, color: K.sub });
    return cy + rowH;
  }
  const all = opts.totalRow ? [...rows, opts.totalRow] : rows;
  for (const [r, row] of all.entries()) {
    const isTotal = opts.totalRow !== undefined && r === all.length - 1;
    if (isTotal) {
      ctx.fillStyle = "#e7e9ee";
      ctx.fillRect(x, cy, w, rowH);
    } else if (r % 2 === 1) {
      ctx.fillStyle = K.zebra;
      ctx.fillRect(x, cy, w, rowH);
    }
    for (const [i, c] of cols.entries()) {
      const cell = row[i] ?? "";
      const cellObj = typeof cell === "string" ? { text: cell } : cell;
      const ax = c.align === "right" ? xs[i]! + cw(i) - 12 : c.align === "center" ? xs[i]! + cw(i) / 2 : xs[i]! + 12;
      if (cellObj.badge) {
        const bw = 30;
        const bx = c.align === "center" ? ax - bw / 2 : c.align === "right" ? ax - bw : ax;
        rr(ctx, bx, cy + (rowH - 28) / 2, bw, 28, 5, cellObj.badge);
        txt(ctx, cellObj.text, bx + bw / 2, cy + rowH / 2 + 1, { max: bw, w: 800, px: 17, color: "#ffffff", align: "center" });
        continue;
      }
      txt(ctx, cellObj.text, ax, cy + rowH / 2 + 1, { max: cw(i) - 18, w: isTotal || cellObj.bold ? 700 : 500, px: 19, color: cellObj.color ?? K.ink, align: c.align ?? "left" });
    }
    ctx.fillStyle = K.line;
    ctx.fillRect(x, cy + rowH - 1, w, 1);
    cy += rowH;
  }
  return cy;
}

/** "Etiket : Değer" bilgi satırları (Maçkolik başlık bilgileri), iki sütun. */
async function infoRows(ctx: SKRSContext2D, x: number, y: number, w: number, rows: ReadonlyArray<readonly [string, string]>, icon?: { row: number; path: string }): Promise<number> {
  const colW = w / 2;
  const lineH = 36;
  for (const [i, [label, value]] of rows.entries()) {
    const cx = x + (i % 2) * colW;
    const cy = y + Math.floor(i / 2) * lineH + lineH / 2;
    txt(ctx, label, cx, cy, { max: 130, w: 500, px: 19, color: K.sub });
    let vx = cx + 130;
    if (icon && icon.row === i) {
      // değerin önüne küçük takım logosu
      await teamLogo(ctx, { name: value, logoPath: icon.path }, vx, cy - 14, 28, 28);
      vx += 36;
    }
    txt(ctx, value, vx, cy, { max: colW - (vx - cx) - 10, w: 600, px: 20, color: K.ink });
  }
  return y + Math.ceil(rows.length / 2) * lineH;
}

/** Sağdaki değer kutusu: büyük değer + alt satırlar. */
function valueBox(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, title: string, big: string, lines: readonly string[]): void {
  rr(ctx, x, y, w, h, 12, K.bar);
  ctx.fillStyle = K.red;
  ctx.fillRect(x, y + 14, 5, h - 28);
  txt(ctx, title, x + 24, y + 34, { max: w - 40, w: 600, px: 18, color: "#aab0ba" });
  txt(ctx, big, x + 24, y + 80, { max: w - 40, w: 800, px: 44, color: "#ffffff" });
  for (const [i, l] of lines.entries()) txt(ctx, l, x + 24, y + 128 + i * 30, { max: w - 40, w: 500, px: 18, color: "#c9ccd2" });
}

async function headerCard(ctx: SKRSContext2D, y: number, o: { image: string | null; imageName: string; round: boolean; title: string; subtitle: string; chips: ReadonlyArray<{ text: string; color: string }>; info: ReadonlyArray<readonly [string, string]>; infoIcon?: { row: number; path: string }; value: { title: string; big: string; lines: readonly string[] } }): Promise<number> {
  const h = 290;
  rr(ctx, PAD, y, INNER, h, 14, K.card);
  // fotoğraf / logo
  const ph = 230;
  const px = PAD + 30;
  const py = y + 30;
  rr(ctx, px, py, ph, ph, 12, K.tile);
  const img = await loadImageCached(o.image);
  if (img) {
    if (o.round) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(px, py, ph, ph, 12);
      ctx.clip();
      const s = Math.max(ph / img.width, ph / img.height);
      ctx.drawImage(img, px + (ph - img.width * s) / 2, py + (ph - img.height * s) / 2, img.width * s, img.height * s);
      ctx.restore();
    } else await teamLogo(ctx, { name: o.imageName, logoPath: o.image }, px + 16, py + 16, ph - 32, ph - 32);
  } else if (o.round) {
    // profil resmi yok: baş harfler
    txt(ctx, o.imageName.slice(0, 2).toLocaleUpperCase("tr-TR"), px + ph / 2, py + ph / 2, { max: ph - 20, w: 800, px: 90, color: "#b3b8c2", align: "center" });
  } else await teamLogo(ctx, { name: o.imageName, logoPath: null }, px + 30, py + 30, ph - 60, ph - 60);

  const vx = W - PAD - 30 - 330;
  const tx = px + ph + 36;
  const tw = vx - 30 - tx;
  txt(ctx, o.title, tx, y + 58, { max: tw, w: 800, px: 50, color: K.ink, min: 28 });
  txt(ctx, o.subtitle, tx, y + 100, { max: tw, w: 500, px: 21, color: K.sub });
  let cx = tx;
  for (const c of o.chips) {
    ctx.font = f(700, 18);
    const cw = Math.min(ctx.measureText(c.text).width + 28, tw - (cx - tx));
    if (cw < 60) break;
    rr(ctx, cx, y + 124, cw, 34, 17, c.color);
    txt(ctx, c.text, cx + cw / 2, y + 142, { max: cw - 20, w: 700, px: 18, color: "#ffffff", align: "center" });
    cx += cw + 10;
  }
  await infoRows(ctx, tx, y + 172, tw, o.info, o.infoIcon);
  valueBox(ctx, vx, y + 30, 330, ph, o.value.title, o.value.big, o.value.lines);
  return y + h;
}

/** Parçaları satır genişliğine sığdığı kadar yan yana dizer, taşarsa alt satıra geçer. Bitiş y'sini döner. */
function wrapLines(ctx: SKRSContext2D, parts: readonly string[], x: number, y: number, max: number): number {
  const lineH = 24;
  ctx.font = f(500, 17);
  let line = "";
  let cy = y + lineH / 2;
  for (const part of parts) {
    const next = line ? `${line} ${part}` : part;
    if (line && ctx.measureText(next).width > max) {
      txt(ctx, line, x, cy, { max, w: 500, px: 17, color: K.sub });
      cy += lineH;
      line = part;
    } else line = next;
  }
  if (line) txt(ctx, line, x, cy, { max, w: 500, px: 17, color: K.sub });
  return cy + lineH / 2;
}

function footer(ctx: SKRSContext2D, y: number, note: string): number {
  txt(ctx, note, PAD, y + 26, { max: INNER, w: 500, px: 17, color: K.sub });
  return y + 52;
}

/** Uzun tuvale çizilen sayfayı kullanılan yüksekliğe keser. */
function crop(src: Canvas, h: number): Buffer {
  const out = createCanvas(W, Math.ceil(h));
  const ctx = out.getContext("2d");
  ctx.fillStyle = K.page;
  ctx.fillRect(0, 0, W, out.height);
  ctx.drawImage(src, 0, 0);
  return out.toBuffer("image/png");
}

function page(): { canvas: Canvas; ctx: SKRSContext2D } {
  ensureFonts();
  const canvas = createCanvas(W, MAX_H);
  // şeffaf bırakılır (box() arka planı altına çizer); zemin crop()'ta
  return { canvas, ctx: canvas.getContext("2d") };
}

// Seviye rengi (FACEIT usulü kademeler): Lv1-3 gri, Lv4-7 sarı, Lv8-9 turuncu, Lv10 kırmızı
function levelColor(level: number): string {
  return level >= 10 ? K.red : level >= 8 ? "#f07b16" : level >= 4 ? "#e0a800" : "#8a929e";
}

/** Sıradaki seviyeye ilerleme: 0..1 ve kalan puan (Lv10'da null). */
function levelProgress(rating: number): { frac: number; toNext: number | null } {
  const lv = levelFor(rating);
  if (lv >= LEVEL_THRESHOLDS.length) return { frac: 1, toNext: null };
  const lo = LEVEL_THRESHOLDS[lv - 1]!;
  const hi = LEVEL_THRESHOLDS[lv]!;
  return { frac: Math.max(0, Math.min(1, (rating - lo) / (hi - lo))), toNext: hi - rating };
}

function levelBadgeAt(ctx: SKRSContext2D, x: number, cy: number, rating: number | null, size: number): void {
  // rating null → maç yok: gri halka, "–"
  const lv = rating === null ? null : levelFor(rating);
  const col = lv === null ? "#4a505b" : levelColor(lv);
  ctx.beginPath();
  ctx.arc(x + size / 2, cy, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = col;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + size / 2, cy, size / 2 - 4, 0, Math.PI * 2);
  ctx.fillStyle = K.bar;
  ctx.fill();
  txt(ctx, lv === null ? "–" : String(lv), x + size / 2, cy + 1, { max: size - 8, w: 800, px: Math.round(size * 0.46), color: col, align: "center" });
}

function progressBar(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, frac: number, color: string, track: string): void {
  rr(ctx, x, y, w, h, h / 2, track);
  if (frac > 0) rr(ctx, x, y, Math.max(h, w * frac), h, h / 2, color);
}

const winRate = (l: PlayerProfile["elo"][number]) => (l.matches > 0 ? `%${Math.round((l.wins / l.matches) * 100)}` : "—");

/**
 * Rekabet bölümü: solda büyük ORTAK puan kartı (ELO = Ranked) — puan, seviye rozeti, sıradaki seviyeye ilerleme çubuğu, istatistik
 * şeridi (tüm maçlar); sağda mod bazında maç / G-M / kazanma %. Oynanmamış mod soluk satır.
 */
function eloSection(ctx: SKRSContext2D, x: number, y: number, w: number, lines: PlayerProfile["elo"]): number {
  const h = 300;
  const gap = 20;
  const lw = Math.round(w * 0.4);
  const rush = lines[0];
  const ranked = lines.slice(1);

  // --- Ortak puan kartı
  rr(ctx, x, y, lw, h, 12, K.bar);
  ctx.fillStyle = K.red;
  ctx.fillRect(x, y + 18, 5, h - 36);
  txt(ctx, "ELO · RANKED PUANI", x + 26, y + 32, { max: lw - 140, w: 700, px: 19, color: "#aab0ba" });
  txt(ctx, "ortak puan · tüm maçlar", x + 26, y + 56, { max: lw - 140, w: 500, px: 16, color: "#7d8591" });
  const played = rush !== undefined && rush.matches > 0;
  const rating = rush?.rating ?? 1000;
  levelBadgeAt(ctx, x + lw - 96, y + 58, played ? rating : null, 72);
  txt(ctx, played ? String(rating) : "1000", x + 26, y + 116, { max: lw - 140, w: 800, px: 64, color: played ? "#ffffff" : "#6b717c" });
  const prog = levelProgress(rating);
  progressBar(ctx, x + 26, y + 158, lw - 52, 10, played ? prog.frac : 0, levelColor(levelFor(rating)), "#2c3038");
  txt(ctx, played ? (prog.toNext === null ? `Lv${levelFor(rating)} · en üst seviye` : `Lv${levelFor(rating) + 1} için ${prog.toNext} puan`) : "Henüz maç yok · herkes 1000 ile başlar", x + 26, y + 186, { max: lw - 52, w: 500, px: 16, color: "#9aa0aa" });
  // istatistik şeridi
  const stats: Array<[string, string]> = [
    ["Maç", played ? String(rush!.matches) : "0"],
    ["G-M", played ? `${rush!.wins}-${rush!.losses}` : "—"],
    ["Kazanma", played ? winRate(rush!) : "—"],
    ["Sıra", played && rush!.rank ? `#${rush!.rank}` : "—"],
    ["En yüksek", played ? String(rush!.best) : "—"],
  ];
  const sw = (lw - 52) / stats.length;
  ctx.fillStyle = "#2c3038";
  ctx.fillRect(x + 26, y + 212, lw - 52, 1);
  for (const [i, [label, value]] of stats.entries()) {
    const cx = x + 26 + i * sw + sw / 2;
    txt(ctx, value, cx, y + 244, { max: sw - 8, w: 700, px: 24, color: played ? "#ffffff" : "#6b717c", align: "center" });
    txt(ctx, label, cx, y + 272, { max: sw - 6, w: 500, px: 15, color: "#8f96a3", align: "center" });
  }

  // --- Ranked listesi
  const rx = x + lw + gap;
  const rw = w - lw - gap;
  rr(ctx, rx, y, rw, h, 12, K.tile);
  txt(ctx, "MOD BAZINDA", rx + 20, y + 30, { max: 200, w: 800, px: 19, color: K.ink });
  txt(ctx, "hepsi aynı puanı değiştirir", rx + 170, y + 31, { max: rw - 190, w: 500, px: 16, color: K.sub });
  // sütun başlıkları
  const colX = { mode: rx + 20, n: rx + rw * 0.52, gm: rx + rw * 0.7, wr: rx + rw - 20 };
  const headY = y + 62;
  txt(ctx, "Mod", colX.mode, headY, { max: 120, w: 700, px: 15, color: K.sub });
  txt(ctx, "Maç", colX.n, headY, { max: 80, w: 700, px: 15, color: K.sub, align: "center" });
  txt(ctx, "G-M", colX.gm, headY, { max: 80, w: 700, px: 15, color: K.sub, align: "center" });
  txt(ctx, "Kazanma", colX.wr, headY, { max: 90, w: 700, px: 15, color: K.sub, align: "right" });
  const rowH = (h - 80) / Math.max(1, ranked.length);
  for (const [i, l] of ranked.entries()) {
    const top = y + 76 + i * rowH;
    const cy = top + rowH / 2;
    const on = l.matches > 0;
    if (i > 0) {
      ctx.fillStyle = K.line;
      ctx.fillRect(rx + 16, top, rw - 32, 1);
    }
    txt(ctx, MODES[l.mode].label, colX.mode, cy, { max: colX.n - colX.mode - 50, w: 700, px: 19, color: on ? K.ink : "#9aa0aa" });
    txt(ctx, String(l.matches), colX.n, cy, { max: 80, w: 700, px: 19, color: on ? K.ink : "#b3b8c2", align: "center" });
    txt(ctx, on ? `${l.wins}-${l.losses}` : "maç yok", colX.gm, cy, { max: 90, w: 600, px: 18, color: on ? K.ink : "#9aa0aa", align: "center" });
    txt(ctx, winRate(l), colX.wr, cy, { max: 90, w: 600, px: 18, color: on ? K.ink : "#b3b8c2", align: "right" });
  }
  return y + h;
}

// ---------------------------------------------------------------- Oyuncu

export interface PlayerImageInput {
  readonly profile: PlayerProfile;
  /** Profil resminin diskteki tam yolu */
  readonly avatarPath: string | null;
  /** Güncel takım logosunun diskteki tam yolu */
  readonly teamLogoPath: string | null;
}

export async function renderPlayerProfileImage(input: PlayerImageInput): Promise<Buffer> {
  const { canvas, ctx } = page();
  const p = input.profile;
  const cur = p.current;
  let y = await topBar(ctx, "Oyuncu Profili");
  y += 24;

  const pos = p.player.position ? POSITIONS[p.player.position].label : "Mevki yok";
  const team = cur?.team?.name ?? "Takımsız";
  const role = cur?.team && cur.team.role !== "player" ? `${cur.team.role.toUpperCase()} Kaptan` : null;
  const topElo = ELO_RANKED_ACTIVE && p.elo[0] && p.elo[0].matches > 0 ? p.elo[0] : undefined;
  y = await headerCard(ctx, y, {
    image: input.avatarPath,
    imageName: p.player.gameName,
    round: true,
    title: p.player.gameName,
    subtitle: `${p.player.gameId} · ${pos} : ${team}${cur?.leagueName ? ` / ${cur.leagueName}` : ""}`,
    chips: [
      { text: pos.toLocaleUpperCase("tr-TR"), color: K.red },
      ...(role ? [{ text: role.toLocaleUpperCase("tr-TR"), color: K.head }] : []),
      ...(topElo ? [{ text: `ELO ${topElo.rating} · Lv${levelFor(topElo.rating)}`, color: "#3b4250" }] : []),
    ],
    info: [
      ["Takım", team],
      ["Lig", cur?.leagueName ?? "—"],
      ["Kayıt", dateTR(p.player.decidedAt ?? p.player.createdAt)],
      ["Kariyer", `${p.career.matches} maç`],
    ],
    ...(input.teamLogoPath && cur?.team ? { infoIcon: { row: 0, path: input.teamLogoPath } } : {}),
    value: {
      title: "Piyasa Değeri",
      big: formatValue(p.values.current),
      lines: [p.values.peak > p.values.current ? `En yüksek: ${formatValue(p.values.peak)}` : "Sezonluk, istatistik bazlı", cur ? `${cur.seasonNumber}. Sezon` : ""].filter(Boolean),
    },
  });
  y += 20;

  // Sezon istatistikleri
  if (cur) {
    const perMatch = cur.matches > 0 ? (cur.goals / cur.matches).toFixed(2).replace(".", ",") : "0,00";
    y = await box(ctx, PAD, y, INNER, `${cur.leagueName ?? "Lig"} ${cur.seasonNumber}. Sezon İstatistikleri`, (top) =>
      tiles(ctx, PAD + 20, top, INNER - 40, [
        { value: String(cur.matches), label: "Maç" },
        { value: String(cur.goals), label: "Gol" },
        { value: String(cur.assists), label: "Asist" },
        { value: String(cur.cleanSheets), label: "CS" },
        { value: perMatch, label: "Gol/M" },
        { value: `${cur.won}-${cur.drawn}-${cur.lost}`, label: "G-B-M" },
        { value: String(cur.potw), label: "Maçın Adamı", color: K.red },
        { value: String(cur.totw), label: "Haftanın Takımı", color: K.red },
      ]),
    );
    y += 20;
  }

  // Rekabet (ELO / Ranked) — bu sezon kapalı (2026-10-08), kutu çizilmez
  if (ELO_RANKED_ACTIVE) {
    y = await box(ctx, PAD, y, INNER, "Rekabet — ELO / Ranked", (top) => eloSection(ctx, PAD + 20, top, INNER - 40, p.elo), "seviye Lv1–Lv10 · herkes 1000 puanla başlar");
    y += 20;
  }

  // İstatistik — sezon bazında
  y = await box(ctx, PAD, y, INNER, "İstatistik — Sezon Bazında", (top) =>
    table(
      ctx, PAD + 20, top, INNER - 40,
      [{ label: "Sezon", flex: 1 }, { label: "Lig", flex: 2 }, { label: "Takım", flex: 2.6 }, { label: "Maç", flex: 0.8, align: "center" }, { label: "Gol", flex: 0.8, align: "center" }, { label: "Asist", flex: 0.8, align: "center" }, { label: "CS", flex: 0.8, align: "center" }],
      p.seasons.map((s) => [`${s.seasonNumber}. Sezon`, s.leagueName, s.teamName, String(s.matches), String(s.goals), String(s.assists), String(s.cleanSheets)]),
      "Henüz onaylı lig maçı yok.",
      p.seasons.length > 0 ? { totalRow: ["TOPLAM", "", "", String(p.career.matches), String(p.career.goals), String(p.career.assists), String(p.career.cleanSheets)] } : {},
    ),
  );
  y += 20;

  // Maçları
  y = await box(ctx, PAD, y, INNER, "Maçları", (top) =>
    table(
      ctx, PAD + 20, top, INNER - 40,
      [{ label: "Sezon / Hafta", flex: 1.4 }, { label: "Ev Sahibi", flex: 2.2, align: "right" }, { label: "Skor", flex: 0.9, align: "center" }, { label: "Deplasman", flex: 2.2 }, { label: "", flex: 0.5, align: "center" }, { label: "G", flex: 0.5, align: "center" }, { label: "A", flex: 0.5, align: "center" }, { label: "CS", flex: 0.5, align: "center" }],
      p.recentMatches.map((m) => [
        `${m.seasonNumber}. Sz · H${m.playRound}`,
        { text: m.homeName, bold: true },
        { text: m.homeScore === null || m.awayScore === null ? "-" : `${m.homeScore} - ${m.awayScore}`, bold: true },
        { text: m.awayName, bold: true },
        m.result ? { text: m.result, badge: RESULT_COLOR[m.result] } : { text: m.forfeit ? "H" : "–", color: K.sub },
        m.goals ? String(m.goals) : "-",
        m.assists ? String(m.assists) : "-",
        m.cleanSheets ? String(m.cleanSheets) : "-",
      ]),
      "Henüz oynanmış lig maçı yok.",
    ),
    "son 8 maç",
  );
  y += 20;

  // İki sütun: Transferler | Kariyer
  const half = (INNER - 20) / 2;
  const transferLabel: Record<PlayerProfile["transfers"][number]["kind"], string> = { transfer: "Transfer", forced: "Zorunlu transfer", release_captain: "Fesih (kaptan)", release_self: "Fesih (kendi isteği)", release_forced: "Zorunlu fesih" };
  const leftEnd = await box(ctx, PAD, y, half, "Transferler", (top) =>
    table(ctx, PAD + 20, top, half - 40, [{ label: "Tarih", flex: 1.1 }, { label: "Tür", flex: 1.4 }, { label: "Takım", flex: 1.6 }], p.transfers.slice(0, 8).map((t) => [dateTR(t.at), t.kind.startsWith("release") ? { text: transferLabel[t.kind], color: K.loss } : { text: transferLabel[t.kind], color: K.win }, t.teamName]), "Transfer/fesih kaydı yok."),
  );
  const rightEnd = await box(ctx, PAD + half + 20, y, half, "Kariyer", (top) =>
    table(ctx, PAD + half + 40, top, half - 40, [{ label: "Sezon", flex: 1 }, { label: "Takım", flex: 2 }, { label: "Durum", flex: 1.1 }], p.teams.map((t) => [`${t.seasonNumber}. Sezon`, { text: t.teamName, bold: true }, t.current ? (t.role && t.role !== "player" ? `${t.role.toUpperCase()} Kaptan` : "Kadroda") : { text: "Ayrıldı", color: K.sub }]), "Takım geçmişi yok."),
  );
  y = Math.max(leftEnd, rightEnd) + 20;

  // İki sütun: Kupalar / Ödüller | Piyasa değeri
  const h = p.honours;
  const hl = await box(ctx, PAD, y, half, "Kupalar / Ödüller", (top) => {
    const a = tiles(ctx, PAD + 20, top, half - 40, [{ value: String(h.champion), label: "Şampiyonluk", color: K.red }, { value: String(h.goals), label: "Gol Kralı" }, { value: String(h.assists), label: "Asist Kralı" }], 92);
    return tiles(ctx, PAD + 20, a + 12, half - 40, [{ value: String(h.cleanSheets), label: "CS Kralı" }, { value: String(h.potw), label: "Maçın Adamı" }, { value: String(h.totw), label: "Haftanın Takımı" }], 92);
  });
  const hr = await box(ctx, PAD + half + 20, y, half, "Piyasa Değeri (sezonluk)", (top) => {
    const rows = p.values.seasons.map((s) => [`${s.seasonNumber}. Sezon`, { text: formatValue(s.value), bold: true }] as Cell[]);
    let end = table(ctx, PAD + half + 40, top, half - 40, [{ label: "Sezon", flex: 1 }, { label: "Değer", flex: 1, align: "right" }], rows, `${formatValue(p.values.current)} (taban; henüz maç yok)`);
    const latest = p.values.seasons[0];
    if (latest) {
      const parts = valueBreakdown(latest.input).map((l) => `${l.label} ${l.amount.toFixed(2).replace(".", ",")}`);
      end = wrapLines(ctx, [`${latest.seasonNumber}. Sezon hesabı:`, ...parts.map((x, i) => (i === 0 ? x : `+ ${x}`))], PAD + half + 40, end + 12, half - 40);
    }
    return end;
  });
  y = Math.max(hl, hr) + 10;

  // 1v1 turnuvaları (2026-10-09): yalnızca girdiği turnuva varsa
  if (p.tournaments.length > 0) {
    y += 10;
    y = await box(ctx, PAD, y, INNER, "1v1 Turnuvaları", (top) => {
      const end = table(
        ctx, PAD + 20, top, INNER - 40,
        [{ label: "Turnuva", flex: 2 }, { label: "Derece", flex: 2.2 }, { label: "G-M", flex: 0.7, align: "center" }],
        p.tournaments.slice(0, 6).map((t) => [{ text: t.name, bold: true }, t.champion ? { text: t.placementPlain, color: K.red, bold: true } : t.placementPlain, `${t.won}-${t.lost}`]),
        "",
      );
      const rows = p.tournaments.slice(0, 3).flatMap((t) => t.rows.map((r) => ({ ...r, name: t.name }))).slice(0, 10);
      if (rows.length === 0) return end;
      return table(
        ctx, PAD + 20, end + 16, INNER - 40,
        [{ label: "Turnuva", flex: 1.8 }, { label: "Tur", flex: 1.4 }, { label: "Rakip", flex: 2 }, { label: "Skor", flex: 0.9, align: "center" }, { label: "", flex: 0.5, align: "center" }],
        rows.map((r) => [r.name, r.round, { text: r.opponent, bold: true }, { text: r.score, bold: true }, r.result ? { text: r.result, badge: RESULT_COLOR[r.result] } : { text: "–", color: K.sub }]),
        "",
      );
    }, "derece: şampiyon · finalist · 3.-4. · elendiği tur");
    y += 10;
  }

  y = footer(ctx, y, "TYL Lig Botu · Maç: oyuncu kadrodayken takımının oynadığı maçlar · yalnızca onaylı sonuçlar");
  return crop(canvas, y);
}

// ---------------------------------------------------------------- Takım

export interface TeamImageInput {
  readonly profile: TeamProfile;
  readonly logoPath: string | null;
}

function scoreText(m: TeamMatchLine): string {
  if (m.homeScore === null || m.awayScore === null) return m.timeMin !== null ? formatTime(m.timeMin) : "-";
  return `${m.homeScore} - ${m.awayScore}`;
}

function pctText(part: number, total: number): string {
  return total === 0 ? "%0" : `%${Math.round((part / total) * 100)}`;
}

export async function renderTeamProfileImage(input: TeamImageInput): Promise<Buffer> {
  const { canvas, ctx } = page();
  const t = input.profile;
  let y = await topBar(ctx, "Takım Profili");
  y += 24;

  const st = t.standing;
  y = await headerCard(ctx, y, {
    image: input.logoPath,
    imageName: t.team.name,
    round: false,
    title: t.team.name,
    subtitle: `${t.league?.name ?? "Lig yok"}${t.season ? ` · ${t.season.number}. Sezon` : ""}${t.league?.status === "finished" ? " (tamamlandı)" : ""}`,
    chips: [
      ...(st ? [{ text: `${st.rank}. SIRA`, color: K.red }, { text: `${st.row.points} PUAN`, color: K.head }] : []),
      ...(t.form.length > 0 ? [{ text: `FORM ${t.form.join(" ")}`, color: "#3b4250" }] : []),
    ],
    info: [
      ["Kaptan (C1)", t.captains.find((c) => c.role === "c1")?.gameName ?? "—"],
      ["Kaptan (C2)", t.captains.find((c) => c.role === "c2")?.gameName ?? "—"],
      ["Kadro", `${t.roster.length} oyuncu`],
      ["Kuruluş", dateTR(t.team.decidedAt ?? t.team.createdAt)],
    ],
    value: {
      title: "Kadro Piyasa Değeri",
      big: formatValue(t.squadValue),
      lines: t.squadElo.average === null ? ["ELO maçı oynayan yok"] : [`ELO ort.: ${t.squadElo.average} (${t.squadElo.rated} oyuncu)`, ...(t.squadElo.best ? [`En yüksek: ${t.squadElo.best.name} ${t.squadElo.best.rating}`] : [])],
    },
  });
  y += 20;

  // Puan durumu
  y = await box(ctx, PAD, y, INNER, "Puan Durumu", (top) => {
    if (!st) {
      txt(ctx, "Bu sezon bir ligde değil.", PAD + 20, top + 24, { max: INNER - 40, w: 500, px: 20, color: K.sub });
      return top + 48;
    }
    const r = st.row;
    const end = tiles(ctx, PAD + 20, top, INNER - 40, [
      { value: `${st.rank}/${st.total}`, label: "Sıra", color: K.red },
      { value: String(r.played), label: "Oynanan" },
      { value: String(r.won), label: "Galibiyet", color: K.win },
      { value: String(r.drawn), label: "Beraberlik", color: K.draw },
      { value: String(r.lost), label: "Mağlubiyet", color: K.loss },
      { value: `${r.goalsFor}-${r.goalsAgainst}`, label: "Atılan-Yenilen" },
      { value: `${r.goalDiff > 0 ? "+" : ""}${r.goalDiff}`, label: "Averaj" },
      { value: String(r.points), label: "Puan", color: K.red },
    ]);
    // form
    let fx = PAD + 20;
    txt(ctx, "Son 5 maç:", fx, end + 30, { max: 140, w: 600, px: 19, color: K.sub });
    fx += 120;
    if (t.form.length === 0) txt(ctx, "—", fx, end + 30, { max: 60, w: 600, px: 19, color: K.sub });
    for (const res of t.form) {
      rr(ctx, fx, end + 16, 30, 28, 5, RESULT_COLOR[res]);
      txt(ctx, res, fx + 15, end + 31, { max: 30, w: 800, px: 17, color: "#ffffff", align: "center" });
      fx += 38;
    }
    return end + 50;
  });
  y += 20;

  // Maçlar
  const matchCols: Col[] = [{ label: "Hafta", flex: 0.8 }, { label: "Ev Sahibi", flex: 2.4, align: "right" }, { label: "Skor / Saat", flex: 1.1, align: "center" }, { label: "Deplasman", flex: 2.4 }, { label: "", flex: 0.6, align: "center" }, { label: "Not", flex: 1.2 }];
  const matchRow = (m: TeamMatchLine): Cell[] => [
    `H${m.playRound}`,
    { text: m.homeName, bold: m.isHome },
    { text: scoreText(m), bold: true },
    { text: m.awayName, bold: !m.isHome },
    m.result ? { text: m.result, badge: RESULT_COLOR[m.result] } : "",
    m.forfeit ? { text: "hükmen", color: K.loss } : m.unreported ? { text: "bildirilmedi", color: K.sub } : m.playRound !== m.round ? { text: `ertelendi (H${m.round})`, color: K.sub } : "",
  ];
  y = await box(ctx, PAD, y, INNER, "Maçlar", (top) => table(ctx, PAD + 20, top, INNER - 40, matchCols, t.matches.map(matchRow), "Fikstür yok."), `${t.matches.filter((m) => m.result !== null).length} sonuç · ${t.matches.filter((m) => m.result === null && !m.unreported).length} maç kaldı`);
  y += 20;

  // İstatistik: oranlar + genel
  const s = t.stats;
  const half = (INNER - 20) / 2;
  const split = (label: string, v: { won: number; drawn: number; lost: number }): Cell[] => {
    const n = v.won + v.drawn + v.lost;
    return [{ text: label, bold: true }, String(n), { text: `${v.won} (${pctText(v.won, n)})`, color: K.win }, { text: `${v.drawn} (${pctText(v.drawn, n)})`, color: "#a57c00" }, { text: `${v.lost} (${pctText(v.lost, n)})`, color: K.loss }];
  };
  const l1 = await box(ctx, PAD, y, half, "Maç Sonucu Oranları", (top) =>
    table(ctx, PAD + 20, top, half - 40, [{ label: "", flex: 1.1 }, { label: "Maç", flex: 0.7, align: "center" }, { label: "G", flex: 1.2, align: "center" }, { label: "B", flex: 1.2, align: "center" }, { label: "M", flex: 1.2, align: "center" }], [split("Toplam", s.total), split("İçerde", s.home), split("Dışarda", s.away)], ""),
  );
  const n = s.total.won + s.total.drawn + s.total.lost;
  const r1 = await box(ctx, PAD + half + 20, y, half, "Genel", (top) => {
    const a = tiles(ctx, PAD + half + 40, top, half - 40, [
      { value: n > 0 ? (s.goalsFor / n).toFixed(2).replace(".", ",") : "0,00", label: "Gol/M" },
      { value: n > 0 ? (s.goalsAgainst / n).toFixed(2).replace(".", ",") : "0,00", label: "Yenilen/M" },
      { value: String(s.cleanSheets), label: "CS" },
      { value: String(s.forfeitLosses), label: "Hükmen", color: s.forfeitLosses > 0 ? K.loss : K.ink },
    ], 92);
    const big = (label: string, m: TeamMatchLine | null, cy: number) => {
      txt(ctx, label, PAD + half + 40, cy, { max: 200, w: 600, px: 18, color: K.sub });
      txt(ctx, m ? `${m.homeName} ${m.homeScore}-${m.awayScore} ${m.awayName} (H${m.playRound})` : "—", PAD + half + 240, cy, { max: half - 240, w: 600, px: 18, color: K.ink });
    };
    big("En farklı galibiyet", s.biggestWin, a + 30);
    big("En farklı mağlubiyet", s.biggestLoss, a + 62);
    return a + 80;
  });
  y = Math.max(l1, r1) + 20;

  // Kadro
  y = await box(ctx, PAD, y, INNER, t.season ? `Kadro — ${t.season.number}. Sezon` : "Kadro", (top) =>
    table(
      ctx, PAD + 20, top, INNER - 40,
      [{ label: "Poz", flex: 0.7, align: "center" }, { label: "Oyuncu", flex: 2.6 }, { label: "Maç", flex: 0.7, align: "center" }, { label: "Gol", flex: 0.7, align: "center" }, { label: "Asist", flex: 0.7, align: "center" }, { label: "CS", flex: 0.7, align: "center" }, { label: "Değer", flex: 1.2, align: "right" }, ...(ELO_RANKED_ACTIVE ? [{ label: "ELO", flex: 1.1, align: "center" as const }] : [])],
      t.roster.map((r) => [
        r.position ? { text: POSITIONS[r.position].short, bold: true, color: K.red } : "—",
        { text: `${r.player.gameName}${r.player.role !== "player" ? ` (${r.player.role.toUpperCase()})` : ""}`, bold: true },
        String(r.matches),
        String(r.goals),
        String(r.assists),
        String(r.cleanSheets),
        formatValue(r.value),
        ...(ELO_RANKED_ACTIVE ? [r.rush.matches > 0 ? { text: `${r.rush.rating} · Lv${levelFor(r.rush.rating)}`, bold: true } : { text: "—", color: K.sub }] : []),
      ]),
      "Kadro boş.",
    ),
    ELO_RANKED_ACTIVE ? "ELO: ortak puan (ELO = Ranked) · seviye" : undefined,
  );
  y += 20;

  // Transfer (Gelen | Giden)
  const g1 = await box(ctx, PAD, y, half, "Gelen", (top) =>
    table(ctx, PAD + 20, top, half - 40, [{ label: "Oyuncu", flex: 1.6 }, { label: "Tarih", flex: 1 }, { label: "Tür", flex: 1 }], t.transfers.in.slice(0, 8).map((x) => [{ text: x.playerName, bold: true }, dateTR(x.at), x.kind === "forced" ? "Zorunlu" : "Transfer"]), "Gelen oyuncu yok."),
  );
  const g2 = await box(ctx, PAD + half + 20, y, half, "Giden", (top) =>
    table(ctx, PAD + half + 40, top, half - 40, [{ label: "Oyuncu", flex: 1.6 }, { label: "Tarih", flex: 1 }, { label: "Tür", flex: 1 }], t.transfers.out.slice(0, 8).map((x) => [{ text: x.playerName, bold: true }, dateTR(x.at), x.kind === "forced" ? "Zorunlu" : x.kind === "self" ? "Kendi isteği" : "Kaptan"]), "Giden oyuncu yok."),
  );
  y = Math.max(g1, g2) + 20;

  // Tarihçe
  const h1 = await box(ctx, PAD, y, half, "Tarihçe", (top) =>
    table(ctx, PAD + 20, top, half - 40, [{ label: "Sezon", flex: 1 }, { label: "Lig", flex: 1.5 }, { label: "Sıra", flex: 1, align: "center" }], t.history.map((h) => [`${h.seasonNumber}. Sezon`, h.leagueName, { text: `${h.rank}. / ${h.total}${h.champion ? "  🏆" : ""}`, bold: true, color: h.champion ? K.red : K.ink }]), "Arşivlenmiş geçmiş sezon yok."),
  );
  const h2 = await box(ctx, PAD + half + 20, y, half, "Tüm Zamanlar Gol Kralları", (top) =>
    table(ctx, PAD + half + 40, top, half - 40, [{ label: "#", flex: 0.4, align: "center" }, { label: "Oyuncu", flex: 2 }, { label: "Gol", flex: 0.7, align: "center" }, { label: "Asist", flex: 0.7, align: "center" }], t.allTimeScorers.map((x, i) => [String(i + 1), { text: x.name, bold: true }, String(x.goals), String(x.assists)]), "Henüz gol yok."),
  );
  y = Math.max(h1, h2) + 10;

  y = footer(ctx, y, "TYL Lig Botu · Maç: oyuncu kadrodayken takımın oynadığı maçlar · yalnızca onaylı sonuçlar");
  return crop(canvas, y);
}
