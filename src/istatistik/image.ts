// Krallık görselleri: kullanıcının şablonları (assets/brand) üzerine yalnızca isim, takım, sayı ve profil resmi çizilir.
//   gol/asist/cs-krali-sablon.jpg (2048×~2575): 3 satır — gri bar = oyuncu, kırmızı bar = takım, sağdaki daire = sayı.
//   Haftanın oyuncusu (maçın adamı) şablon kullanmaz: koddan çizilir, yalnızca logo.png okunur (aşağıda).
//   haftanin-takimi-sablon.jpg (1600×1382): sahadaki 4 kurdele = ilk 4 (FV / OS / DF / GK), soldaki 4 şerit = yedekler.
// Koordinatlar bu şablon dosyalarına göre piksel ölçümüdür; şablon değişirse yeniden ölçülür. Saf çizim.

import { createCanvas, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import type { Position } from "../kayit/positions.ts";
import { POSITIONS } from "../kayit/positions.ts";
import { TEXT, WHITE, centeredText, drawSeasonTagAt, drawTeamLogo, ensureFonts, fitText, font, loadImageCached, template, type SeasonTagSpec } from "../lig/image.ts";
import type { TeamOfWeek } from "./rank.ts";
import type { PlayerTotals } from "./stats.ts";

export type LeaderKind = "goals" | "assists" | "cleanSheets";

const LEADERS = {
  file: { goals: "gol-krali-sablon.jpg", assists: "asist-krali-sablon.jpg", cleanSheets: "cs-krali-sablon.jpg" } as Record<LeaderKind, string>,
  /** Her satır: gri bar (oyuncu) ve kırmızı bar (takım) y aralıkları, sayı dairesinin merkezi */
  rows: [
    { grey: [701, 929], red: [929, 1057], circle: { cx: 1811, cy: 813 } },
    { grey: [1235, 1441], red: [1441, 1576], circle: { cx: 1811, cy: 1338 } },
    { grey: [1749, 1955], red: [1955, 2090], circle: { cx: 1811, cy: 1852 } },
  ] as ReadonlyArray<{ grey: readonly [number, number]; red: readonly [number, number]; circle: { cx: number; cy: number } }>,
  textX: 880,
  nameMax: 760,
  teamMax: 760,
} as const;

const TOTW = {
  file: "haftanin-takimi-sablon.jpg",
  /** Sahadaki kurdeleler (şablondaki etiket sırası: FV üstte, GK altta) */
  ribbons: { fw: { cx: 1145, cy: 157 }, os: { cx: 1215, cy: 432 }, def: { cx: 1090, cy: 700 }, gk: { cx: 1145, cy: 1002 } } as Record<Position, { cx: number; cy: number }>,
  ribbonMax: 196,
  /** Soldaki beyaz şeritler: yedekler (GK, DF, OS, FV sırası) */
  stripes: [282, 477, 672, 862] as readonly number[],
  stripeX: 44,
  /** Beyaz şeridin düz kısmı ~x 370'e kadar; sonrası tırtıklı kırmızı uç */
  stripeMax: 320,
  /** Şablondaki "#sezon14": x 1312-1550, y 1308-1343; zemin 188,0,0 */
  seasonTag: { cover: { x: 1298, y: 1298, w: 266, h: 54 }, right: 1552, baseline: 1343, capHeight: 35, bg: "#bc0000" } as SeasonTagSpec,
} as const;

const DARK_RED = "#9c0f12";

function leftText(ctx: SKRSContext2D, text: string, x: number, cy: number, maxWidth: number, weight: 500 | 700, px: number, minPx: number, color: string): void {
  const s = fitText(ctx, text, maxWidth, weight, px, minPx);
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(s, x, cy + 2);
  ctx.textBaseline = "alphabetic";
}

// ---------------------------------------------------------------- Krallık tabloları

/** Gol / asist / CS kralı: ilk 3 (fazlası sığmaz). */
export async function renderLeadersImage(kind: LeaderKind, rows: readonly PlayerTotals[]): Promise<Buffer> {
  ensureFonts();
  const tpl = await template(LEADERS.file[kind]);
  const canvas = createCanvas(tpl.width, tpl.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(tpl, 0, 0);
  for (const [i, row] of rows.slice(0, LEADERS.rows.length).entries()) {
    const slot = LEADERS.rows[i]!;
    leftText(ctx, row.gameName, LEADERS.textX, (slot.grey[0] + slot.grey[1]) / 2, LEADERS.nameMax, 700, 92, 44, TEXT);
    leftText(ctx, row.teamName, LEADERS.textX, (slot.red[0] + slot.red[1]) / 2, LEADERS.teamMax, 700, 60, 30, WHITE);
    centeredText(ctx, String(row[kind]), slot.circle.cx, slot.circle.cy, 150, 700, 96, 60, WHITE);
  }
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Haftanın oyuncusu (maçın adamı)
// Şablonsuz, koddan çizilen kart (1200×1500). Tek dış kaynak lig logosu (assets/brand/logo.png): başlıkta küçük,
// arka planda büyük filigran. Logo değişince kart kendiliğinden uyar; ölçülecek koordinat yoktur.

const POTW = {
  w: 1200,
  h: 1500,
  logoFile: "logo.png",
  /** Soldaki dikey kırmızı şerit; içerik ortası şeridin sağında kalan alanın ortası */
  band: 96,
  red: "#b80000",
  deepRed: "#7a0006",
  accent: "#f4c2c5",
  avatar: { cy: 640, d: 460 },
  badge: 150,
  nameCy: 990,
  teamCy: 1068,
  stats: { top: 1135, h: 200, w: 300, gap: 30 },
  footer: { top: 1395 },
} as const;

export interface MvpImageInput {
  readonly seasonNumber: number;
  /** Biten hafta (kartta "N. Hafta") */
  readonly round: number;
  readonly leagueName: string;
  readonly player: PlayerTotals;
  /** Profil resminin diskteki tam yolu (yoksa baş harfler) */
  readonly avatarPath: string | null;
  /** Oyuncunun takım logosunun diskteki tam yolu (yoksa baş harf rozeti) */
  readonly teamLogoPath: string | null;
}

async function brandLogo(): Promise<Image | null> {
  try {
    return await template(POTW.logoFile);
  } catch {
    return null;
  }
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Resmi daireye "cover" kırpar (kısa kenar daireyi doldurur). */
function drawCircleImage(ctx: SKRSContext2D, img: Image, cx: number, cy: number, d: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.clip();
  const s = Math.max(d / img.width, d / img.height);
  ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s);
  ctx.restore();
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] ?? "?";
  const b = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : (parts[0]?.[1] ?? "");
  return (a + b).toLocaleUpperCase("tr-TR");
}

export async function renderMvpImage(input: MvpImageInput): Promise<Buffer> {
  ensureFonts();
  const { w: W, h: H, band } = POTW;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const cx = (band + W) / 2;
  const logo = await brandLogo();

  // 1) Zemin: koyu kırmızıdan siyaha, avatarın arkasında kırmızı parıltı, ince çapraz çizgiler
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#3a0508");
  bg.addColorStop(0.55, "#16020a");
  bg.addColorStop(1, "#070102");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(cx, POTW.avatar.cy, 60, cx, POTW.avatar.cy, 620);
  glow.addColorStop(0, "rgba(220, 20, 30, 0.55)");
  glow.addColorStop(1, "rgba(220, 20, 30, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
  ctx.lineWidth = 2;
  for (let x = -H; x < W; x += 30) {
    ctx.beginPath();
    ctx.moveTo(x, H);
    ctx.lineTo(x + H, 0);
    ctx.stroke();
  }
  ctx.restore();

  // 2) Filigran: büyük logo, sağa yaslı ve soluk
  if (logo) {
    const lh = 1250;
    const lw = (logo.width * lh) / logo.height;
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.drawImage(logo, W - lw * 0.78, 170, lw, lh);
    ctx.restore();
  }

  // 3) Sol şerit: lig adı dikey
  ctx.fillStyle = POTW.red;
  ctx.fillRect(0, 0, band, H);
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.fillRect(band, 0, 8, H);
  ctx.save();
  ctx.translate(band / 2, H / 2);
  ctx.rotate(-Math.PI / 2);
  centeredText(ctx, "TÜRKİYE YÜCELER LİGİ", 0, 0, H - 120, 700, 60, 30, WHITE);
  ctx.restore();

  // 4) Başlık: logo + HAFTANIN / OYUNCUSU + sezon·hafta etiketi
  const headX = band + 60;
  let textX = headX;
  if (logo) {
    const lh = 190;
    const lw = (logo.width * lh) / logo.height;
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = 24;
    ctx.drawImage(logo, headX, 56, lw, lh);
    ctx.restore();
    textX = headX + lw + 40;
  }
  const titleMax = W - textX - 50;
  leftText(ctx, "HAFTANIN", textX, 100, titleMax, 500, 62, 36, WHITE);
  leftText(ctx, "OYUNCUSU", textX, 180, titleMax, 700, 112, 60, WHITE);
  const tag = `${input.seasonNumber}. SEZON · ${input.round}. HAFTA`;
  ctx.font = font(700, 34);
  const tagW = Math.min(ctx.measureText(tag).width + 48, titleMax);
  ctx.fillStyle = POTW.red;
  roundRect(ctx, textX, 232, tagW, 52, 26);
  ctx.fill();
  centeredText(ctx, tag, textX + tagW / 2, 258, tagW - 36, 700, 34, 20, WHITE);

  // 5) Profil resmi: beyaz + kırmızı halka, dışında parıltı
  const { cy, d } = POTW.avatar;
  ctx.save();
  ctx.shadowColor = "rgba(255, 40, 50, 0.9)";
  ctx.shadowBlur = 70;
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 + 22, 0, Math.PI * 2);
  ctx.fillStyle = POTW.red;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 + 12, 0, Math.PI * 2);
  ctx.fillStyle = WHITE;
  ctx.fill();
  const avatar = await loadImageCached(input.avatarPath);
  if (avatar) {
    drawCircleImage(ctx, avatar, cx, cy, d);
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
    ctx.fillStyle = "#1c0305";
    ctx.fill();
    centeredText(ctx, initialsOf(input.player.gameName), cx, cy, d * 0.7, 700, 190, 80, WHITE);
  }

  // Mevki rozeti (sol alt) ve takım logosu (sağ alt), halkanın üstüne biner
  const r = d / 2 + 12;
  const off = r * Math.SQRT1_2;
  if (input.player.position) {
    const pw = 150;
    const ph = 64;
    const px = cx - off - pw / 2;
    const py = cy + off - ph / 2;
    ctx.fillStyle = WHITE;
    roundRect(ctx, px - 6, py - 6, pw + 12, ph + 12, (ph + 12) / 2);
    ctx.fill();
    ctx.fillStyle = POTW.red;
    roundRect(ctx, px, py, pw, ph, ph / 2);
    ctx.fill();
    centeredText(ctx, POSITIONS[input.player.position].short, px + pw / 2, py + ph / 2, pw - 30, 700, 40, 24, WHITE);
  }
  const b = POTW.badge;
  const bx = cx + off;
  const by = cy + off;
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = 20;
  ctx.beginPath();
  ctx.arc(bx, by, b / 2, 0, Math.PI * 2);
  ctx.fillStyle = WHITE;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(bx, by, b / 2, 0, Math.PI * 2);
  ctx.lineWidth = 6;
  ctx.strokeStyle = POTW.red;
  ctx.stroke();
  const inner = b * 0.66;
  await drawTeamLogo(ctx, { id: input.player.teamId, name: input.player.teamName, logoPath: input.teamLogoPath }, bx - inner / 2, by - inner / 2, inner, inner);

  // 6) İsim ve takım
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.shadowBlur = 16;
  centeredText(ctx, input.player.gameName, cx, POTW.nameCy, W - band - 140, 700, 112, 52, WHITE);
  ctx.restore();
  centeredText(ctx, input.player.teamName.toLocaleUpperCase("tr-TR"), cx, POTW.teamCy, W - band - 200, 700, 46, 28, POTW.accent);

  // 7) İstatistik kartları: GOL / ASİST / CS
  const s = POTW.stats;
  const values = [input.player.goals, input.player.assists, input.player.cleanSheets];
  const labels = ["GOL", "ASİST", "CS"];
  const total = s.w * 3 + s.gap * 2;
  for (let i = 0; i < 3; i++) {
    const x = cx - total / 2 + i * (s.w + s.gap);
    const card = ctx.createLinearGradient(0, s.top, 0, s.top + s.h);
    card.addColorStop(0, "rgba(255, 255, 255, 0.10)");
    card.addColorStop(1, "rgba(255, 255, 255, 0.03)");
    ctx.fillStyle = card;
    roundRect(ctx, x, s.top, s.w, s.h, 28);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(230, 40, 50, 0.85)";
    ctx.stroke();
    ctx.fillStyle = POTW.red;
    roundRect(ctx, x + s.w / 2 - 50, s.top - 4, 100, 8, 4);
    ctx.fill();
    centeredText(ctx, String(values[i]), x + s.w / 2, s.top + 88, s.w - 40, 700, 118, 60, WHITE);
    centeredText(ctx, labels[i]!, x + s.w / 2, s.top + 164, s.w - 40, 700, 38, 24, POTW.accent);
  }

  // 8) Alt bant: lig adı solda, #sezonN sağda
  const f = POTW.footer.top;
  ctx.fillStyle = POTW.deepRed;
  ctx.fillRect(band, f, W - band, H - f);
  ctx.fillStyle = POTW.red;
  ctx.fillRect(band, f, W - band, 8);
  const fy = (f + 8 + H) / 2;
  leftText(ctx, input.leagueName.toLocaleUpperCase("tr-TR"), band + 60, fy, 560, 700, 44, 26, WHITE);
  ctx.font = font(700, 44);
  ctx.fillStyle = WHITE;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(`#sezon${input.seasonNumber}`, W - 60, fy + 2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Haftanın takımı

export interface TeamOfWeekImageInput {
  readonly seasonNumber: number;
  readonly team: TeamOfWeek;
}

export async function renderTeamOfWeekImage(input: TeamOfWeekImageInput): Promise<Buffer> {
  ensureFonts();
  const tpl = await template(TOTW.file);
  const canvas = createCanvas(tpl.width, tpl.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(tpl, 0, 0);

  for (const pos of ["fw", "os", "def", "gk"] as const) {
    const p = input.team.starters[pos];
    const r = TOTW.ribbons[pos];
    centeredText(ctx, p?.gameName ?? "—", r.cx, r.cy, TOTW.ribbonMax, 700, 36, 18, WHITE);
  }
  const subOrder = ["gk", "def", "os", "fw"] as const;
  for (const [i, pos] of subOrder.entries()) {
    const p = input.team.subs[pos];
    leftText(ctx, `${POSITIONS[pos].short}  ${p?.gameName ?? "—"}`, TOTW.stripeX, TOTW.stripes[i]!, TOTW.stripeMax, 700, 54, 28, DARK_RED);
  }

  drawSeasonTagAt(ctx, input.seasonNumber, TOTW.seasonTag);
  return canvas.toBuffer("image/png");
}

