// Sezon sonu görselleri (kullanıcı isteği 2026-09-26: "şampiyonluk olunca kadro yazacak, tebrik edilecek; görsel açıdan eksik olmasın"):
//   Şampiyon: büyük logo + "ŞAMPİYON", sezon karnesi (maç, G-B-M, puan, averaj), şampiyon kadro (profil resmi, mevki, kaptan, G/A/CS), tebrik.
//   Sezon ödülleri: ilk üç (kürsü), gol / asist / CS kralları, sezonun takımı (mevki başına), en çok "maçın adamı" seçilen.
// Yükseklik içeriğe göre hesaplanır; dosya yolları çağırandan gelir. Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { POSITIONS, POSITION_KEYS, type Position } from "../kayit/positions.ts";
import { sectionTitle } from "./duyuru.ts";
import { C, avatar, background, chamfer, ensureFonts, footer, header, hexCell, panel, slant, teamLogo, text, upper } from "./tyl.ts";

const W = 1200;
const GOLD = "#f2c230";

export interface SeasonTeamRef {
  readonly name: string;
  readonly logoPath: string | null;
}

export interface ChampionPlayer {
  readonly name: string;
  readonly avatarPath: string | null;
  readonly position: Position | null;
  readonly role: "c1" | "c2" | "player";
  readonly goals: number;
  readonly assists: number;
  readonly cleanSheets: number;
}

export interface ChampionInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly team: SeasonTeamRef;
  readonly record: { readonly played: number; readonly won: number; readonly drawn: number; readonly lost: number; readonly gf: number; readonly ga: number; readonly points: number };
  /** İkinciyle puan farkı (null: tek takım) */
  readonly margin: number | null;
  readonly roster: readonly ChampionPlayer[];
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

function goldText(ctx: SKRSContext2D, s: string, cx: number, cy: number, px: number, max: number): void {
  ctx.save();
  ctx.shadowColor = "rgba(242, 194, 48, 0.45)";
  ctx.shadowBlur = 30;
  text(ctx, s, cx, cy, { max, weight: 900, px, color: GOLD, align: "center" });
  ctx.restore();
}

/** Sayı kutusu: altıgen, üstte değer, altta etiket. */
function statCell(ctx: SKRSContext2D, x: number, y: number, w: number, value: string, label: string, hot = false): void {
  hexCell(ctx, x, y, w, 64);
  ctx.fillStyle = hot ? C.red : "#232327";
  ctx.fill();
  text(ctx, value, x + w / 2, y + 26, { max: w - 20, weight: 900, px: 34, color: C.white, align: "center" });
  text(ctx, label, x + w / 2, y + 52, { max: w - 20, weight: 600, px: 16, color: hot ? "#ffd9db" : C.muted, align: "center" });
}

const ROSTER_ROW = 104;
const roleLabel = (r: ChampionPlayer["role"]) => (r === "c1" ? "C1" : r === "c2" ? "C2" : "");
const posShort = (p: Position | null) => (p ? POSITIONS[p].short : "—");

export async function renderChampionImage(input: ChampionInput): Promise<Buffer> {
  ensureFonts();
  const heroH = 560;
  const recordH = 96;
  const rosterH = 64 + input.roster.length * ROSTER_ROW;
  const H = 330 + heroH + 30 + recordH + 40 + rosterH + 40 + 170 + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: 330 + heroH / 2, h: 700 } });
  let y = (await header(ctx, W, { kicker: "ŞAMPİYON", title: upper(input.team.name), chip: `${upper(input.leagueName)} · ${input.seasonNumber}. SEZON` })) + 10;

  // Kahraman alanı: altın ışık + büyük logo + yıldızlar + ŞAMPİYON yazısı
  chamfer(ctx, 50, y, W - 100, heroH, 36, "diag");
  panel(ctx, y, heroH, { hot: true, stroke: GOLD, lineWidth: 5 });
  const glow = ctx.createRadialGradient(W / 2, y + 230, 20, W / 2, y + 230, 380);
  glow.addColorStop(0, "rgba(242, 194, 48, 0.35)");
  glow.addColorStop(1, "rgba(242, 194, 48, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(50, y, W - 100, heroH);
  ctx.save();
  ctx.beginPath();
  chamfer(ctx, 50, y, W - 100, heroH, 36, "diag");
  ctx.clip();
  // ışık huzmeleri
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = GOLD;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(W / 2, y + 230);
    ctx.lineTo(W / 2 + Math.cos(a) * 520, y + 230 + Math.sin(a) * 520);
    ctx.lineTo(W / 2 + Math.cos(a + 0.12) * 520, y + 230 + Math.sin(a + 0.12) * 520);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
  ctx.shadowBlur = 40;
  await teamLogo(ctx, input.team, W / 2 - 170, y + 60, 340, 340);
  ctx.restore();
  ctx.restore();
  for (const [i, dx] of [-1, 0, 1].entries()) {
    star(ctx, W / 2 + dx * 70, y + 38 + (i === 1 ? -6 : 0), i === 1 ? 26 : 20);
    ctx.fillStyle = GOLD;
    ctx.fill();
  }
  goldText(ctx, "ŞAMPİYON", W / 2, y + 450, 110, W - 200);
  text(ctx, `${upper(input.team.name)} · ${input.seasonNumber}. SEZON ${upper(input.leagueName)} ŞAMPİYONU`, W / 2, y + 522, { max: W - 180, weight: 700, px: 30, min: 18, color: C.white, align: "center" });
  y += heroH + 30;

  // Sezon karnesi
  const r = input.record;
  const cells: Array<[string, string, boolean]> = [
    [String(r.points), "PUAN", true],
    [String(r.played), "MAÇ", false],
    [`${r.won}-${r.drawn}-${r.lost}`, "G-B-M", false],
    [`${r.gf}-${r.ga}`, "GOL", false],
    [`${r.gf - r.ga >= 0 ? "+" : ""}${r.gf - r.ga}`, "AVERAJ", false],
    [input.margin === null ? "—" : `+${input.margin}`, "FARK", false],
  ];
  const cw = (W - 100 - 5 * 14) / 6;
  for (const [i, [v, l, hot]] of cells.entries()) statCell(ctx, 50 + i * (cw + 14), y + 14, cw, v, l, hot);
  y += recordH + 40;

  // Şampiyon kadro
  y = sectionTitle(ctx, y, "Şampiyon Kadro");
  for (const p of input.roster) {
    const top = y;
    chamfer(ctx, 50, top, W - 100, ROSTER_ROW - 14, 16, "diag");
    panel(ctx, top, ROSTER_ROW - 14, { stroke: p.role === "player" ? C.line : C.red, lineWidth: 2 });
    await avatar(ctx, p.avatarPath, p.name, 110, top + 45, 64, 4);
    slant(ctx, 170, top + 26, 76, 38, 10);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, posShort(p.position), 208, top + 45, { max: 60, weight: 700, px: 24, color: C.white, align: "center" });
    text(ctx, p.name, 266, top + 45, { max: 440, weight: 900, px: 38, min: 20, color: C.white });
    if (p.role !== "player") {
      slant(ctx, 700, top + 28, 64, 34, 9);
      ctx.fillStyle = GOLD;
      ctx.fill();
      text(ctx, roleLabel(p.role), 732, top + 45, { max: 50, weight: 900, px: 24, color: "#1a1406", align: "center" });
    }
    const stats: Array<[number, string]> = [[p.goals, "GOL"], [p.assists, "ASİST"], [p.cleanSheets, "CS"]];
    for (const [i, [v, l]] of stats.entries()) {
      const x = 800 + i * 112;
      text(ctx, String(v), x + 48, top + 34, { max: 96, weight: 900, px: 36, color: v > 0 ? C.white : C.muted, align: "center" });
      text(ctx, l, x + 48, top + 66, { max: 96, weight: 600, px: 18, color: C.muted, align: "center" });
    }
    y += ROSTER_ROW;
  }
  y += 40;

  // Tebrik
  chamfer(ctx, 50, y, W - 100, 150, 28, "diag");
  panel(ctx, y, 150, { stroke: GOLD, lineWidth: 3 });
  goldText(ctx, "TEBRİKLER!", W / 2, y + 58, 72, W - 200);
  text(ctx, `Sezonu zirvede tamamlayan ${input.team.name} kadrosunu ve kaptanlarını kutlarız.`, W / 2, y + 116, { max: W - 180, weight: 600, px: 28, min: 18, color: C.silver, align: "center" });

  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Sezon ödülleri

export interface AwardPlayer {
  readonly name: string;
  readonly team: string;
  readonly avatarPath: string | null;
  readonly value: number;
}

export interface SeasonAwardsInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  /** Final tablonun ilk üçü (sırayla) */
  readonly podium: ReadonlyArray<SeasonTeamRef & { readonly points: number }>;
  readonly kings: { readonly goals: AwardPlayer | null; readonly assists: AwardPlayer | null; readonly cleanSheets: AwardPlayer | null };
  readonly seasonTeam: Partial<Record<Position, { readonly name: string; readonly team: string; readonly avatarPath: string | null }>>;
  readonly mvp: (AwardPlayer & { readonly value: number }) | null;
}

export async function renderSeasonAwardsImage(input: SeasonAwardsInput): Promise<Buffer> {
  ensureFonts();
  const podiumH = 420;
  const kingsH = 64 + 330;
  const teamH = 64 + 290;
  const mvpH = input.mvp ? 64 + 150 : 0;
  const H = 330 + 20 + podiumH + 30 + kingsH + 30 + teamH + (mvpH ? 30 + mvpH : 0) + 180;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = (await header(ctx, W, { kicker: `${input.seasonNumber}. SEZON`, title: "ÖDÜLLERİ", chip: `${upper(input.leagueName)} · SEZON SONU` })) + 20;

  // Kürsü: 2 - 1 - 3
  const colW = (W - 100 - 2 * 24) / 3;
  const order: Array<[number, number, string]> = [[1, 110, "2."], [0, 40, "1."], [2, 150, "3."]];
  for (const [col, [idx, lift, label]] of order.entries()) {
    const t = input.podium[idx];
    if (!t) continue;
    const x = 50 + col * (colW + 24);
    const top = y + lift;
    const h = podiumH - lift;
    chamfer(ctx, x, top, colW, h, 22, "diag");
    panel(ctx, top, h, { hot: idx === 0, stroke: idx === 0 ? GOLD : idx === 1 ? C.silver : "#b06a2c", lineWidth: 3 });
    // yazılar panelin altına yaslanır; logo kalan alana sığar (kürsü yüksekliği farklı)
    const ly = top + h - 128;
    const logo = Math.min(idx === 0 ? 180 : 140, ly - top - 50);
    await teamLogo(ctx, t, x + colW / 2 - logo / 2, top + (ly - 30 - top - logo) / 2, logo, logo);
    if (idx === 0) goldText(ctx, label, x + colW / 2, ly, 48, colW - 20);
    else text(ctx, label, x + colW / 2, ly, { max: colW - 20, weight: 900, px: 44, color: idx === 1 ? C.silver : "#d08a4c", align: "center" });
    text(ctx, upper(t.name), x + colW / 2, ly + 50, { max: colW - 30, weight: 900, px: 32, min: 16, color: C.white, align: "center" });
    text(ctx, `${t.points} PUAN`, x + colW / 2, ly + 88, { max: colW - 30, weight: 700, px: 26, color: C.muted, align: "center" });
  }
  y += podiumH + 30;

  // Krallar
  y = sectionTitle(ctx, y, "Sezonun Kralları");
  const kings: Array<[string, AwardPlayer | null, string]> = [
    ["GOL KRALI", input.kings.goals, "GOL"],
    ["ASİST KRALI", input.kings.assists, "ASİST"],
    ["CS KRALI", input.kings.cleanSheets, "CS"],
  ];
  for (const [i, [title, p, unit]] of kings.entries()) {
    const x = 50 + i * (colW + 24);
    chamfer(ctx, x, y, colW, 310, 22, "diag");
    panel(ctx, y, 310, { stroke: C.red, lineWidth: 2 });
    slant(ctx, x + 20, y + 16, colW - 40, 40, 12);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, title, x + colW / 2, y + 37, { max: colW - 70, weight: 700, px: 26, color: C.white, align: "center" });
    if (!p) {
      text(ctx, "—", x + colW / 2, y + 170, { max: colW - 40, weight: 900, px: 60, color: C.muted, align: "center" });
      continue;
    }
    await avatar(ctx, p.avatarPath, p.name, x + colW / 2, y + 128, 110, 5);
    text(ctx, p.name, x + colW / 2, y + 214, { max: colW - 30, weight: 900, px: 34, min: 16, color: C.white, align: "center" });
    text(ctx, upper(p.team), x + colW / 2, y + 250, { max: colW - 30, weight: 600, px: 22, min: 14, color: C.muted, align: "center" });
    text(ctx, `${p.value} ${unit}`, x + colW / 2, y + 286, { max: colW - 30, weight: 900, px: 30, color: GOLD, align: "center" });
  }
  y += 330 + 30;

  // Sezonun takımı
  y = sectionTitle(ctx, y, "Sezonun Takımı");
  const pw = (W - 100 - 3 * 20) / 4;
  for (const [i, pos] of POSITION_KEYS.entries()) {
    const x = 50 + i * (pw + 20);
    const p = input.seasonTeam[pos];
    chamfer(ctx, x, y, pw, 270, 20, "diag");
    panel(ctx, y, 270, { stroke: p ? C.red : C.line, lineWidth: 2 });
    slant(ctx, x + pw / 2 - 50, y + 14, 100, 38, 10);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, POSITIONS[pos].short, x + pw / 2, y + 33, { max: 80, weight: 900, px: 26, color: C.white, align: "center" });
    if (!p) {
      text(ctx, "—", x + pw / 2, y + 150, { max: pw - 20, weight: 900, px: 50, color: C.muted, align: "center" });
      continue;
    }
    await avatar(ctx, p.avatarPath, p.name, x + pw / 2, y + 122, 96, 4);
    text(ctx, p.name, x + pw / 2, y + 200, { max: pw - 20, weight: 900, px: 28, min: 14, color: C.white, align: "center" });
    text(ctx, upper(p.team), x + pw / 2, y + 236, { max: pw - 20, weight: 600, px: 19, min: 12, color: C.muted, align: "center" });
  }
  y += 290;

  if (input.mvp) {
    y += 30;
    y = sectionTitle(ctx, y, "En Çok Maçın Adamı");
    chamfer(ctx, 50, y, W - 100, 130, 24, "diag");
    panel(ctx, y, 130, { hot: true, stroke: C.red, lineWidth: 3 });
    await avatar(ctx, input.mvp.avatarPath, input.mvp.name, 130, y + 65, 90, 5);
    text(ctx, input.mvp.name, 200, y + 48, { max: 620, weight: 900, px: 44, min: 22, color: C.white });
    text(ctx, upper(input.mvp.team), 200, y + 94, { max: 620, weight: 600, px: 24, color: C.silver });
    goldText(ctx, `${input.mvp.value}×`, W - 190, y + 58, 70, 220);
    text(ctx, "MAÇIN ADAMI", W - 190, y + 108, { max: 220, weight: 700, px: 20, color: C.muted, align: "center" });
  }

  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
