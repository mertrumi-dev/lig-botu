// ELO (Rush) ve Ranked kanal görselleri (kullanıcı isteği 2026-09-26: "yönetim panelleri hariç her şey görsel"). TYL görsel diliyle
// koddan çizilir: Rush kuyruğu, Ranked paneli, lobi kartı, maç kartı, kesin sonuç, iptal, liderlik tablosu, ceza, /elo ve /rank kartı.
// Takımlar Kırmızı / Mavi renkleriyle ayrılır; seviye (Lv1–Lv10) renkli rozetle gösterilir. Veritabanı bilgisi burada yok; saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { HOST_SETUP_MIN, levelFor } from "../elo/rating.ts";
import { TONE, bullets, bulletsH, sectionTitle, statusPanel, type Tone } from "./duyuru.ts";
import { C, avatar, background, chamfer, ensureFonts, footer, header, panel, slant, text, upper } from "./tyl.ts";

const W = 1200;
const BLUE = "#1f6fe0";
const BLUE_DARK = "#0d3a7a";
export type TeamSide = "red" | "blue";
const SIDE = {
  red: { label: "KIRMIZI", color: C.red, dark: C.redDark },
  blue: { label: "MAVİ", color: BLUE, dark: BLUE_DARK },
} as const;

/** Seviye rengi (profil kartıyla aynı basamaklar): 1-3 gri, 4-7 sarı, 8-9 turuncu, 10 kırmızı. */
function levelColor(level: number): string {
  return level >= 10 ? C.red : level >= 8 ? "#f07b16" : level >= 4 ? "#e0a800" : "#8a929e";
}

/** Yuvarlak seviye rozeti: renkli halka + ortada seviye numarası. rating null → gri "–". */
function levelChip(ctx: SKRSContext2D, cx: number, cy: number, rating: number | null, d: number): void {
  const lv = rating === null ? null : levelFor(rating);
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
  ctx.fillStyle = lv === null ? "#4a4a50" : levelColor(lv);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, d / 2 - Math.max(3, d * 0.1), 0, Math.PI * 2);
  ctx.fillStyle = "#101012";
  ctx.fill();
  text(ctx, lv === null ? "–" : String(lv), cx, cy + 1, { max: d * 0.8, weight: 900, px: Math.round(d * 0.5), color: C.white, align: "center" });
}

const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n)}`;

// ---------------------------------------------------------------- Ortak: oyuncu satırı ve takım paneli

export interface ArenaPlayer {
  readonly name: string;
  readonly rating: number;
  /** Rush mevkisi (kaleci / hücum); Ranked'de yok */
  readonly position?: "gk" | "fw" | null;
}

const ROW_H = 64;

/** Satır: mevki etiketi (varsa), seviye rozeti, ad, sağda puan (ya da sağ metin). */
function playerRow(ctx: SKRSContext2D, x: number, cy: number, w: number, p: ArenaPlayer, right: { text: string; color: string } | null, badge?: string): void {
  let nx = x + 20;
  if (p.position) {
    chamfer(ctx, nx, cy - 16, 64, 32, 8, "diag");
    ctx.fillStyle = p.position === "gk" ? C.redDark : C.panelHi;
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, p.position === "gk" ? "GK" : "HÜC", nx + 32, cy + 1, { max: 56, weight: 700, px: 20, color: C.white, align: "center" });
    nx += 78;
  }
  levelChip(ctx, nx + 20, cy, p.rating, 40);
  nx += 54;
  const rightW = right ? Math.min(190, Math.max(110, right.text.length * 17)) : 0;
  const badgeW = badge ? 80 : 0;
  text(ctx, p.name, nx, cy + 1, { max: w - (nx - x) - rightW - badgeW - 20, weight: 700, px: 30, min: 18, color: C.white });
  if (badge) {
    const bx = x + w - rightW - badgeW - 10;
    slant(ctx, bx, cy - 14, 72, 28, 8);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, badge, bx + 36, cy + 1, { max: 64, weight: 900, px: 18, color: C.white, align: "center" });
  }
  if (right) text(ctx, right.text, x + w - 20, cy + 1, { max: rightW - 10, weight: 700, px: 28, min: 16, color: right.color, align: "right" });
}

/** Takım paneli: renkli başlık şeridi + oyuncu satırları. Yüksekliği döner. */
function teamPanel(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  w: number,
  side: TeamSide,
  subtitle: string,
  rows: number,
  draw: (cy: number, i: number) => void,
  count: number,
): number {
  const h = 76 + rows * ROW_H + 14;
  chamfer(ctx, x, y, w, h, 22, "diag");
  panel(ctx, y, h, { stroke: SIDE[side].color, lineWidth: 3 });
  slant(ctx, x + 18, y + 16, w - 36, 46, 12);
  ctx.fillStyle = SIDE[side].color;
  ctx.fill();
  text(ctx, `${SIDE[side].label} TAKIM`, x + 40, y + 40, { max: w / 2, weight: 900, px: 28, color: C.white });
  text(ctx, subtitle, x + w - 40, y + 40, { max: w / 2 - 40, weight: 700, px: 22, color: C.white, align: "right" });
  for (let i = 0; i < count; i++) {
    const cy = y + 76 + i * ROW_H + ROW_H / 2;
    if (i > 0) {
      ctx.fillStyle = C.line;
      ctx.fillRect(x + 20, cy - ROW_H / 2, w - 40, 1);
    }
    draw(cy, i);
  }
  return h;
}

/** Ortadaki kısa etiket (ör. "VS"). */
function centerChip(ctx: SKRSContext2D, cy: number, label: string): void {
  slant(ctx, W / 2 - 42, cy - 22, 84, 44, 12);
  ctx.fillStyle = C.white;
  ctx.fill();
  text(ctx, label, W / 2, cy + 1, { max: 70, weight: 900, px: 28, color: C.bg, align: "center" });
}

// ---------------------------------------------------------------- Maç kartı (eşleşme bulununca)

export interface ArenaMatchInput {
  /** "RUSH MAÇI", "RANKED 2V2", "HAZIRLIK MAÇI" */
  readonly title: string;
  /** "ELO · MAÇ #12" */
  readonly chip: string;
  readonly footerLeft: string;
  readonly red: readonly ArenaPlayer[];
  readonly blue: readonly ArenaPlayer[];
  readonly hostName: string | null;
  readonly room: { readonly name: string; readonly password: string };
  readonly rules: readonly string[];
}

const avg = (ps: readonly ArenaPlayer[]) => (ps.length ? Math.round(ps.reduce((s, p) => s + p.rating, 0) / ps.length) : 0);

export async function renderArenaMatchImage(input: ArenaMatchInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, input.red.length, input.blue.length);
  const teamH = 76 + rows * ROW_H + 14;
  const H = 330 + teamH + 30 + 170 + 30 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.chip });
  const colW = (W - 100 - 40) / 2;
  for (const [side, x] of [["red", 50], ["blue", 50 + colW + 40]] as const) {
    const team = input[side];
    teamPanel(ctx, x, y, colW, side, `ORT. ${avg(team)}`, rows, (cy, i) => playerRow(ctx, x, cy, colW, team[i]!, { text: String(team[i]!.rating), color: C.silver }, team[i]!.name === input.hostName ? "HOST" : undefined), team.length);
  }
  centerChip(ctx, y + teamH / 2, "VS");
  y += teamH + 30;

  // oda bilgisi
  chamfer(ctx, 50, y, W - 100, 170, 26, "diag");
  panel(ctx, y, 170, { hot: true, stroke: C.red, lineWidth: 3 });
  text(ctx, "ODA KURUCU", 90, y + 40, { max: 300, weight: 700, px: 24, color: C.silver });
  text(ctx, input.hostName ?? "—", 90, y + 90, { max: 440, weight: 900, px: 50, min: 24, color: C.white });
  text(ctx, `odayı ${HOST_SETUP_MIN} dk içinde kurmak zorunda`, 90, y + 136, { max: 440, weight: 600, px: 22, color: C.muted });
  const bx = W / 2 + 20;
  for (const [i, [k, v]] of ([["ODA ADI", input.room.name], ["ŞİFRE", input.room.password]] as const).entries()) {
    const cy = y + 55 + i * 62;
    text(ctx, k, bx, cy, { max: 150, weight: 700, px: 24, color: C.silver });
    slant(ctx, bx + 150, cy - 24, W - 50 - 40 - (bx + 150), 48, 12);
    ctx.fillStyle = C.bg;
    ctx.fill();
    text(ctx, v, bx + 180, cy + 1, { max: 300, weight: 900, px: 32, color: C.white });
  }
  y += 170 + 30;
  y = sectionTitle(ctx, y, "Maç kuralları");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Kesin sonuç

export interface ArenaResultPlayer {
  readonly name: string;
  readonly before: number;
  readonly after: number;
  readonly position?: "gk" | "fw" | null;
}

export interface ArenaResultInput {
  readonly title: string;
  readonly chip: string;
  readonly footerLeft: string;
  readonly redScore: number;
  readonly blueScore: number;
  readonly winner: TeamSide;
  readonly red: readonly ArenaResultPlayer[];
  readonly blue: readonly ArenaResultPlayer[];
  /** "Otomatik kesinleşti" / "Kesinleştiren: X" */
  readonly note: string;
  /** Puansız maç (Hazırlık Maçı): puan değişimi yerine kadro gösterilir */
  readonly unrated?: boolean;
}

export async function renderArenaResultImage(input: ArenaResultInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, input.red.length, input.blue.length);
  const teamH = 76 + rows * ROW_H + 14;
  const H = 330 + 230 + 30 + teamH + 60 + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.chip });

  // skor paneli
  const sh = 230;
  chamfer(ctx, 50, y, W - 100, sh, 30, "diag");
  panel(ctx, y, sh, { hot: true, stroke: SIDE[input.winner].color, lineWidth: 4 });
  for (const side of ["red", "blue"] as const) {
    const cx = side === "red" ? 250 : W - 250;
    const won = input.winner === side;
    text(ctx, SIDE[side].label, cx, y + 60, { max: 320, weight: 900, px: 44, color: SIDE[side].color, align: "center" });
    slant(ctx, cx - 90, y + 100, 180, 44, 12);
    ctx.fillStyle = won ? TONE.ok : C.panelHi;
    ctx.fill();
    text(ctx, won ? "KAZANDI" : "KAYBETTİ", cx, y + 123, { max: 160, weight: 900, px: 26, color: won ? C.white : C.muted, align: "center" });
  }
  ctx.save();
  ctx.shadowColor = C.redGlow;
  ctx.shadowBlur = 30;
  text(ctx, `${input.redScore} – ${input.blueScore}`, W / 2, y + 100, { max: 360, weight: 900, px: 140, color: C.white, align: "center" });
  ctx.restore();
  text(ctx, input.note, W / 2, y + 196, { max: W - 200, weight: 600, px: 24, color: C.silver, align: "center" });
  y += sh + 30;

  const colW = (W - 100 - 40) / 2;
  for (const [side, x] of [["red", 50], ["blue", 50 + colW + 40]] as const) {
    const team = input[side];
    teamPanel(
      ctx,
      x,
      y,
      colW,
      side,
      input.unrated ? "KADRO" : "PUAN DEĞİŞİMİ",
      rows,
      (cy, i) => {
        const p = team[i]!;
        if (input.unrated) {
          playerRow(ctx, x, cy, colW - 20, { name: p.name, rating: p.after, position: p.position ?? null }, null);
          return;
        }
        const d = p.after - p.before;
        playerRow(ctx, x, cy, colW - 96, { name: p.name, rating: p.after, position: p.position ?? null }, { text: `${p.before} → ${p.after}`, color: C.silver });
        slant(ctx, x + colW - 108, cy - 17, 88, 34, 10);
        ctx.fillStyle = d >= 0 ? TONE.ok : C.red;
        ctx.fill();
        text(ctx, signed(d), x + colW - 64, cy + 1, { max: 76, weight: 900, px: 24, color: C.white, align: "center" });
      },
      team.length,
    );
  }
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- İptal

export async function renderArenaCancelledImage(input: { title: string; chip: string; footerLeft: string; byName: string }): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 150 + 200;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  const y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.chip });
  statusPanel(ctx, y + 10, "MAÇ İPTAL EDİLDİ", `Puan işlenmedi · iptal eden ${input.byName}`, false);
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Liderlik tablosu

export interface LeaderRowImage {
  readonly name: string;
  readonly rating: number;
  readonly wins: number;
  readonly losses: number;
}

export interface LeaderboardInput {
  /** "ELO LİDERLİK" / "RANKED LİDERLİK" */
  readonly title: string;
  readonly chip: string;
  readonly footerLeft: string;
  /** Tek tablo (Rush) tam genişlik; birden çok tablo (Ranked modları) iki sütun */
  readonly boards: ReadonlyArray<{ readonly title: string; readonly rows: readonly LeaderRowImage[] }>;
  /** Tabloların altındaki kısa not */
  readonly note: string;
}

const MEDAL = ["#e8b923", "#c0c4cc", "#c27a3a"];
const LB_ROW = 58;

function leaderTable(ctx: SKRSContext2D, x: number, y: number, w: number, title: string, rows: readonly LeaderRowImage[], slots: number): void {
  const h = 76 + slots * LB_ROW + 14;
  chamfer(ctx, x, y, w, h, 22, "diag");
  panel(ctx, y, h, { stroke: C.line, lineWidth: 2 });
  slant(ctx, x + 18, y + 16, w - 36, 46, 12);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, upper(title), x + 40, y + 40, { max: w - 220, weight: 900, px: 28, color: C.white });
  text(ctx, "G-M   PUAN", x + w - 40, y + 40, { max: 180, weight: 700, px: 20, color: C.white, align: "right" });
  if (rows.length === 0) {
    text(ctx, "Henüz maç yok", x + w / 2, y + 76 + LB_ROW / 2, { max: w - 60, weight: 600, px: 26, color: C.muted, align: "center" });
    return;
  }
  for (const [i, r] of rows.entries()) {
    const cy = y + 76 + i * LB_ROW + LB_ROW / 2;
    if (i > 0) {
      ctx.fillStyle = C.line;
      ctx.fillRect(x + 20, cy - LB_ROW / 2, w - 40, 1);
    }
    // sıra: ilk 3 madalya rengi
    if (i < 3) {
      chamfer(ctx, x + 22, cy - 18, 46, 36, 8, "diag");
      ctx.fillStyle = MEDAL[i]!;
      ctx.fill();
    }
    text(ctx, String(i + 1), x + 45, cy + 1, { max: 40, weight: 900, px: 24, color: i < 3 ? C.bg : C.silver, align: "center" });
    levelChip(ctx, x + 102, cy, r.rating, 38);
    text(ctx, r.name, x + 134, cy + 1, { max: w - 134 - 210, weight: 700, px: 28, min: 16, color: C.white });
    text(ctx, `${r.wins}-${r.losses}`, x + w - 130, cy + 1, { max: 90, weight: 600, px: 24, color: C.muted, align: "right" });
    text(ctx, String(r.rating), x + w - 30, cy + 1, { max: 90, weight: 900, px: 30, color: i === 0 ? MEDAL[0]! : C.white, align: "right" });
  }
}

export async function renderLeaderboardImage(input: LeaderboardInput): Promise<Buffer> {
  ensureFonts();
  const single = input.boards.length === 1;
  const perRow = single ? 1 : 2;
  // her sıranın yüksekliği o sıradaki en uzun tabloya göre (boş tablo yanındakine uyar, alt sıra gereksiz uzamaz)
  const gridRows: Array<{ slots: number; h: number }> = [];
  for (let i = 0; i < input.boards.length; i += perRow) {
    const slots = Math.max(1, ...input.boards.slice(i, i + perRow).map((b) => b.rows.length));
    gridRows.push({ slots, h: 76 + slots * LB_ROW + 14 });
  }
  const gridH = gridRows.reduce((s, r) => s + r.h + 30, 0);
  const H = 330 + gridH + 50 + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.chip });
  const colW = single ? W - 100 : (W - 100 - 30) / 2;
  for (const [r, row] of gridRows.entries()) {
    for (let c = 0; c < perRow; c++) {
      const b = input.boards[r * perRow + c];
      if (b) leaderTable(ctx, 50 + c * (colW + 30), y, colW, b.title, b.rows, row.slots);
    }
    y += row.h + 30;
  }
  text(ctx, input.note, W / 2, y + 16, { max: W - 100, weight: 600, px: 22, color: C.muted, align: "center" });
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Ceza

export interface PenaltyInput {
  readonly title: string;
  readonly footerLeft: string;
  readonly player: { readonly name: string; readonly avatarPath: string | null };
  /** "Rush" / "Ranked 2v2" */
  readonly modeLabel: string;
  /** Düşülen puan (pozitif); 0 = puan cezası yok */
  readonly points: number;
  readonly before: number;
  readonly after: number;
  /** "Kuyruğa girme yasağı · 27.09 18:30'a kadar" ya da null */
  readonly ban: string | null;
  readonly reason: string;
  readonly byName: string;
}

export async function renderPenaltyImage(input: PenaltyInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 300 + 30 + 110 + 3 * 44 + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: upper(input.modeLabel) });
  await avatar(ctx, input.player.avatarPath, input.player.name, 210, y + 140, 230, 8);
  text(ctx, input.player.name, 400, y + 60, { max: W - 450, weight: 900, px: 60, min: 28, color: C.white });
  // puan kutusu
  const px = 400;
  const py = y + 110;
  chamfer(ctx, px, py, W - 50 - px, 160, 24, "diag");
  panel(ctx, py, 160, { stroke: C.red, lineWidth: 3 });
  if (input.points > 0) {
    text(ctx, `−${input.points} PUAN`, px + 30, py + 60, { max: 360, weight: 900, px: 64, color: C.red });
    text(ctx, `${input.modeLabel}: ${input.before} → ${input.after}`, px + 30, py + 122, { max: W - 50 - px - 60, weight: 700, px: 30, color: C.silver });
  } else {
    text(ctx, "PUAN CEZASI YOK", px + 30, py + 60, { max: 460, weight: 900, px: 52, color: C.silver });
    text(ctx, `${input.modeLabel}: ${input.after}`, px + 30, py + 122, { max: W - 50 - px - 60, weight: 700, px: 30, color: C.silver });
  }
  y += 300 + 30;
  // yasak şeridi
  chamfer(ctx, 50, y, W - 100, 90, 22, "diag");
  ctx.fillStyle = input.ban ? TONE.bad : TONE.off;
  ctx.fill();
  text(ctx, upper(input.ban ?? "Yasak yok"), W / 2, y + 46, { max: W - 180, weight: 900, px: 38, min: 22, color: C.white, align: "center" });
  y += 110;
  for (const [i, l] of [`Sebep: ${input.reason}`, `Veren: ${input.byName}`].entries()) {
    text(ctx, l, W / 2, y + 22 + i * 44, { max: W - 160, weight: 600, px: 28, min: 18, color: C.silver, align: "center" });
  }
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Rush kuyruğu

export interface RushQueueInput {
  readonly players: readonly ArenaPlayer[];
  readonly size: number;
  readonly goalkeepers: number;
  readonly rules: readonly string[];
}

const SLOT_H = 84;

export async function renderRushQueueImage(input: RushQueueInput): Promise<Buffer> {
  ensureFonts();
  const slotRows = Math.ceil(input.size / 2);
  const H = 330 + 150 + 30 + 64 + slotRows * SLOT_H + 30 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: "ELO KUYRUĞU", chip: "4V4 SOLO KUYRUK" });
  const gks = input.players.filter((p) => p.position === "gk").length;
  const full = input.players.length >= input.size;
  y = statusPanel(ctx, y + 10, `${input.players.length}/${input.size} OYUNCU`, `Kaleci ${gks}/${input.goalkeepers} · ${full ? "takımlar kuruluyor" : `${input.size - input.players.length} kişi daha gerekiyor`}`, input.players.length > 0) + 30;
  y = sectionTitle(ctx, y, "Kuyruktakiler");
  const colW = (W - 100 - 20) / 2;
  for (let i = 0; i < input.size; i++) {
    const x = 50 + (i % 2) * (colW + 20);
    const top = y + Math.floor(i / 2) * SLOT_H;
    const p = input.players[i];
    chamfer(ctx, x, top + 6, colW, SLOT_H - 12, 14, "diag");
    panel(ctx, top + 6, SLOT_H - 12, { stroke: p ? C.red : C.line, lineWidth: 2 });
    const cy = top + SLOT_H / 2;
    if (p) playerRow(ctx, x, cy, colW, p, { text: String(p.rating), color: C.silver });
    else text(ctx, "BOŞ YER", x + colW / 2, cy + 1, { max: colW - 40, weight: 700, px: 24, color: C.muted, align: "center" });
  }
  y += slotRows * SLOT_H + 30;
  y = sectionTitle(ctx, y, "Nasıl işler");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, "ELO", null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Ranked paneli (sabit)

export interface RankedPanelInput {
  /** Varsayılan "RANKED" / "REKABETÇİ EŞLEŞME" / "Ranked" (Hazırlık Maçı paneli kendi başlığını verir) */
  readonly title?: string;
  readonly chip?: string;
  readonly footerLeft?: string;
  readonly modes: ReadonlyArray<{ readonly title: string; readonly sub: string; readonly scrim: boolean }>;
  readonly rules: readonly string[];
}

export async function renderRankedPanelImage(input: RankedPanelInput): Promise<Buffer> {
  ensureFonts();
  const tileH = 170;
  const H = 330 + tileH + 40 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title ?? "RANKED", chip: input.chip ?? "REKABETÇİ EŞLEŞME" });
  const n = input.modes.length;
  const gap = 20;
  const tw = (W - 100 - gap * (n - 1)) / n;
  for (const [i, m] of input.modes.entries()) {
    const x = 50 + i * (tw + gap);
    chamfer(ctx, x, y, tw, tileH, 22, "diag");
    panel(ctx, y, tileH, { hot: !m.scrim, stroke: m.scrim ? TONE.pending : C.red, lineWidth: 3 });
    text(ctx, m.title, x + tw / 2, y + 72, { max: tw - 30, weight: 900, px: 64, min: 30, color: C.white, align: "center" });
    text(ctx, upper(m.sub), x + tw / 2, y + 132, { max: tw - 30, weight: 700, px: 24, color: m.scrim ? TONE.pending : C.silver, align: "center" });
  }
  y += tileH + 40;
  y = sectionTitle(ctx, y, "Nasıl işler");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, input.footerLeft ?? "Ranked", null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Lobi kartı

export interface LobbyInput {
  readonly lobbyId: number;
  readonly modeLabel: string;
  readonly size: number;
  readonly members: ReadonlyArray<ArenaPlayer & { readonly accepted: boolean; readonly leader: boolean }>;
  readonly status: { readonly text: string; readonly tone: Tone };
  readonly lines: readonly string[];
  /** Altbilgi (varsayılan "Ranked") */
  readonly footerLeft?: string;
}

export async function renderLobbyImage(input: LobbyInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 64 + input.size * SLOT_H + 30 + 90 + 20 + input.lines.length * 44 + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: `LOBİ #${input.lobbyId}`, chip: upper(input.modeLabel) });
  const average = avg(input.members);
  y = sectionTitle(ctx, y, `Oyuncular · ort. ${average || "—"}`);
  for (let i = 0; i < input.size; i++) {
    const top = y + i * SLOT_H;
    const m = input.members[i];
    chamfer(ctx, 50, top + 6, W - 100, SLOT_H - 12, 14, "diag");
    panel(ctx, top + 6, SLOT_H - 12, { stroke: m ? (m.accepted ? TONE.ok : TONE.pending) : C.line, lineWidth: 2 });
    const cy = top + SLOT_H / 2;
    if (!m) {
      text(ctx, "BOŞ YER", W / 2, cy + 1, { max: 400, weight: 700, px: 24, color: C.muted, align: "center" });
      continue;
    }
    playerRow(ctx, 50, cy, W - 100 - 200, m, { text: String(m.rating), color: C.silver }, m.leader ? "LİDER" : undefined);
    slant(ctx, W - 50 - 190, cy - 18, 170, 36, 10);
    ctx.fillStyle = m.accepted ? TONE.ok : TONE.pending;
    ctx.fill();
    text(ctx, m.accepted ? "HAZIR" : "BEKLENİYOR", W - 50 - 105, cy + 1, { max: 150, weight: 900, px: 22, color: m.accepted ? C.white : C.bg, align: "center" });
  }
  y += input.size * SLOT_H + 30;
  chamfer(ctx, 50, y, W - 100, 90, 22, "diag");
  ctx.fillStyle = TONE[input.status.tone];
  ctx.fill();
  text(ctx, upper(input.status.text), W / 2, y + 46, { max: W - 180, weight: 900, px: 40, min: 22, color: input.status.tone === "pending" ? C.bg : C.white, align: "center" });
  y += 110;
  for (const [i, l] of input.lines.entries()) text(ctx, l, W / 2, y + 22 + i * 44, { max: W - 160, weight: 600, px: 26, min: 18, color: C.silver, align: "center" });
  footer(ctx, W, H, input.footerLeft ?? "Ranked", null);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- /elo ve /rank kartı

export interface ArenaProfileMode {
  readonly title: string;
  readonly rating: number;
  readonly matches: number;
  readonly wins: number;
  readonly losses: number;
  readonly streak: number;
  readonly best: number;
  readonly rank: number | null;
}

export interface ArenaProfileInput {
  /** "ELO" / "RANKED" */
  readonly title: string;
  readonly player: { readonly name: string; readonly avatarPath: string | null };
  readonly modes: readonly ArenaProfileMode[];
  readonly recent: ReadonlyArray<{ readonly label: string; readonly won: boolean; readonly score: string; readonly delta: number }>;
  /** "Kuyruğa girme yasağı · 27.09 18:30'a kadar" ya da null */
  readonly ban: string | null;
  readonly footerLeft: string;
}

const CARD_H = 250;
const RECENT_H = 58;

function modeCard(ctx: SKRSContext2D, x: number, y: number, w: number, m: ArenaProfileMode): void {
  const played = m.matches > 0;
  chamfer(ctx, x, y, w, CARD_H, 24, "diag");
  panel(ctx, y, CARD_H, { hot: played, stroke: played ? C.red : C.line, lineWidth: 3 });
  text(ctx, upper(m.title), x + 30, y + 38, { max: w - 60, weight: 900, px: 30, color: C.silver });
  levelChip(ctx, x + 70, y + 120, played ? m.rating : null, 84);
  text(ctx, played ? String(m.rating) : "—", x + 130, y + 106, { max: w - 160, weight: 900, px: 76, color: C.white });
  text(ctx, played ? `Lv${levelFor(m.rating)}${m.rank ? ` · #${m.rank}` : ""}` : "Henüz maç yok", x + 132, y + 158, { max: w - 160, weight: 700, px: 26, color: played ? C.silver : C.muted });
  const stats: Array<[string, string]> = [
    ["MAÇ", String(m.matches)],
    ["G-M", played ? `${m.wins}-${m.losses}` : "—"],
    ["SERİ", played ? signed(m.streak) : "—"],
    ["EN YÜKSEK", played ? String(m.best) : "—"],
  ];
  const sw = (w - 40) / stats.length;
  for (const [i, [k, v]] of stats.entries()) {
    const cx = x + 20 + sw * i + sw / 2;
    text(ctx, v, cx, y + 204, { max: sw - 10, weight: 900, px: 28, color: C.white, align: "center" });
    text(ctx, k, cx, y + 232, { max: sw - 10, weight: 600, px: 16, color: C.muted, align: "center" });
  }
}

export async function renderArenaProfileImage(input: ArenaProfileInput): Promise<Buffer> {
  ensureFonts();
  const perRow = input.modes.length === 1 ? 1 : 2;
  const cardRows = Math.ceil(input.modes.length / perRow);
  const recentRows = Math.max(1, input.recent.length);
  const H = 330 + 200 + (input.ban ? 110 : 0) + cardRows * (CARD_H + 24) + 20 + 64 + recentRows * RECENT_H + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: upper(input.player.name) });
  await avatar(ctx, input.player.avatarPath, input.player.name, 150, y + 90, 160, 6);
  text(ctx, input.player.name, 270, y + 70, { max: W - 320, weight: 900, px: 60, min: 28, color: C.white });
  const best = input.modes.filter((m) => m.matches > 0).sort((a, b) => b.rating - a.rating)[0];
  text(ctx, best ? `En iyi: ${best.title} · ${best.rating} puan · Lv${levelFor(best.rating)}` : "Henüz maç yok · herkes 1000 puanla başlar", 272, y + 130, { max: W - 320, weight: 600, px: 28, color: C.silver });
  y += 200;
  if (input.ban) {
    chamfer(ctx, 50, y, W - 100, 90, 22, "diag");
    ctx.fillStyle = TONE.bad;
    ctx.fill();
    text(ctx, upper(input.ban), W / 2, y + 46, { max: W - 180, weight: 900, px: 34, min: 20, color: C.white, align: "center" });
    y += 110;
  }
  const cw = perRow === 1 ? W - 100 : (W - 100 - 24) / 2;
  for (const [i, m] of input.modes.entries()) modeCard(ctx, 50 + (i % perRow) * (cw + 24), y + Math.floor(i / perRow) * (CARD_H + 24), cw, m);
  y += cardRows * (CARD_H + 24) + 20;
  y = sectionTitle(ctx, y, "Son maçlar");
  if (input.recent.length === 0) text(ctx, "Henüz maç yok", W / 2, y + RECENT_H / 2, { max: 400, weight: 600, px: 26, color: C.muted, align: "center" });
  for (const [i, r] of input.recent.entries()) {
    const cy = y + i * RECENT_H + RECENT_H / 2;
    slant(ctx, 60, cy - 18, 120, 36, 10);
    ctx.fillStyle = r.won ? TONE.ok : C.red;
    ctx.fill();
    text(ctx, r.won ? "GALİBİYET" : "MAĞLUBİYET", 120, cy + 1, { max: 110, weight: 900, px: 18, color: C.white, align: "center" });
    text(ctx, r.label, 200, cy + 1, { max: 520, weight: 700, px: 28, min: 16, color: C.white });
    text(ctx, r.score, W - 250, cy + 1, { max: 200, weight: 700, px: 28, color: C.silver, align: "right" });
    text(ctx, signed(r.delta), W - 60, cy + 1, { max: 120, weight: 900, px: 30, color: r.delta >= 0 ? TONE.ok : C.red, align: "right" });
  }
  footer(ctx, W, H, input.footerLeft, null);
  return canvas.toBuffer("image/png");
}
