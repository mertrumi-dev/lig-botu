// Krallık görselleri: kullanıcının şablonları (assets/brand) üzerine yalnızca isim, takım, sayı ve profil resmi çizilir.
//   gol/asist/cs-krali-sablon.jpg (2048×~2575): 3 satır — gri bar = oyuncu, kırmızı bar = takım, sağdaki daire = sayı.
//   macin-adami-sablon.jpg (2033×3451): kurdele = isim + takım, altındaki siyah yuva = profil resmi, üç daire = gol / asist / CS.
//   haftanin-takimi-sablon.jpg (1600×1382): sahadaki 4 kurdele = ilk 4 (FV / OS / DF / GK), soldaki 4 şerit = yedekler.
// Koordinatlar bu şablon dosyalarına göre piksel ölçümüdür; şablon değişirse yeniden ölçülür. Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Position } from "../kayit/positions.ts";
import { POSITIONS } from "../kayit/positions.ts";
import { TEXT, WHITE, centeredText, drawSeasonTagAt, ensureFonts, fitText, loadImageCached, template, type SeasonTagSpec } from "../lig/image.ts";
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

const MVP = {
  file: "macin-adami-sablon.jpg",
  banner: { cx: 1227, nameCy: 1540, teamCy: 1648, max: 1140 },
  avatar: { cx: 1226, cy: 1866, d: 236 },
  circles: [
    { cx: 817, cy: 2496 },
    { cx: 1231, cy: 2496 },
    { cx: 1646, cy: 2496 },
  ],
  /** Şablondaki "#sezon14": x 1613-1940, y 3352-3405; zemin 184,0,0 */
  seasonTag: { cover: { x: 1590, y: 3340, w: 380, h: 78 }, right: 1940, baseline: 3405, capHeight: 53, bg: "#b80000" } as SeasonTagSpec,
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

// ---------------------------------------------------------------- Maçın adamı

export interface MvpImageInput {
  readonly seasonNumber: number;
  readonly player: PlayerTotals;
  /** Profil resminin diskteki tam yolu (yoksa yuva boş kalır) */
  readonly avatarPath: string | null;
}

export async function renderMvpImage(input: MvpImageInput): Promise<Buffer> {
  ensureFonts();
  const tpl = await template(MVP.file);
  const canvas = createCanvas(tpl.width, tpl.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(tpl, 0, 0);

  centeredText(ctx, input.player.gameName, MVP.banner.cx, MVP.banner.nameCy, MVP.banner.max, 700, 112, 56, WHITE);
  centeredText(ctx, input.player.teamName, MVP.banner.cx, MVP.banner.teamCy, MVP.banner.max, 500, 60, 34, WHITE);

  const avatar = await loadImageCached(input.avatarPath);
  if (avatar) {
    const { cx, cy, d } = MVP.avatar;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    // Kare kırp: kısa kenarı daireye sığdır (contain yerine cover)
    const s = Math.max(d / avatar.width, d / avatar.height);
    ctx.drawImage(avatar, cx - (avatar.width * s) / 2, cy - (avatar.height * s) / 2, avatar.width * s, avatar.height * s);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = WHITE;
    ctx.stroke();
  }

  const values = [input.player.goals, input.player.assists, input.player.cleanSheets];
  for (const [i, c] of MVP.circles.entries()) centeredText(ctx, String(values[i]), c.cx, c.cy, 220, 700, 150, 80, WHITE);

  drawSeasonTagAt(ctx, input.seasonNumber, MVP.seasonTag);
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

