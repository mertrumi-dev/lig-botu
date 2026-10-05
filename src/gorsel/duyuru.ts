// Kanal duyuru görselleri (kullanıcı isteği 2026-09-26: "yönetim panelleri hariç her şey görsel"): TYL görsel diliyle koddan çizilir.
//   Saat ayarlama başladı: son saat + bu haftanın maçları (logolar) + kısa kurallar.
//   Transfer dönemi açıldı / kapandı: durum + ligin takımları (logo, kadro sayısı) + kısa kurallar.
//   Transfer / zorunlu transfer: oyuncu → takım, durum şeridi (bekliyor / onaylandı / reddedildi / iptal).
//   Fesih / zorunlu fesih: takım → oyuncu, nasıl feshedildi, sebep, kalan kadro.
// Yükseklik içeriğe göre önceden hesaplanır. Dosya yolları çağırandan gelir (veritabanı bilgisi burada yok). Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { POSITIONS, type Position } from "../kayit/positions.ts";
import { C, avatar, background, chamfer, ensureFonts, footer, header, panel, slant, teamLogo, text, upper } from "./tyl.ts";

const W = 1200;

export interface CardTeam {
  readonly name: string;
  readonly logoPath: string | null;
}

/** Durum rengi: bekleyen sarı, olumlu yeşil, olumsuz kırmızı, kapanmış gri (renk tek başına anlam taşımaz; yanında yazı var). */
export const TONE = { pending: "#e0a800", ok: "#1f9d55", bad: C.red, off: "#5a5a60" } as const;
export type Tone = keyof typeof TONE;

/** Bölüm başlığı: kırmızı eğik şerit + beyaz yazı. Bittiği y'yi döner. */
export function sectionTitle(ctx: SKRSContext2D, y: number, title: string): number {
  slant(ctx, 50, y, 460, 48, 14);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, upper(title), 80, y + 25, { max: 410, weight: 700, px: 28, color: C.white });
  ctx.fillStyle = C.redDark;
  ctx.fillRect(520, y + 22, W - 570, 4);
  return y + 64;
}

/** Madde işaretli kısa kurallar. Bittiği y'yi döner. */
export function bullets(ctx: SKRSContext2D, y: number, lines: readonly string[]): number {
  for (const [i, l] of lines.entries()) {
    const cy = y + i * 46 + 23;
    slant(ctx, 60, cy - 8, 22, 16, 6);
    ctx.fillStyle = C.red;
    ctx.fill();
    text(ctx, l, 98, cy, { max: W - 150, weight: 600, px: 27, min: 18, color: C.silver });
  }
  return y + lines.length * 46;
}
export const bulletsH = (n: number) => n * 46;

/** Büyük durum paneli (ör. "AÇILDI", "SON SAAT 20:00"). */
export function statusPanel(ctx: SKRSContext2D, y: number, big: string, small: string, hot: boolean): number {
  const h = 150;
  chamfer(ctx, 50, y, W - 100, h, 28, "diag");
  panel(ctx, y, h, { hot, stroke: hot ? C.red : C.muted, lineWidth: 4 });
  ctx.save();
  if (hot) {
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 30;
  }
  text(ctx, big, W / 2, y + 66, { max: W - 200, weight: 900, px: 84, color: C.white, align: "center" });
  ctx.restore();
  text(ctx, small, W / 2, y + 122, { max: W - 200, weight: 600, px: 26, color: C.silver, align: "center" });
  return y + h;
}

// ---------------------------------------------------------------- Saat ayarlama başladı

export interface ScheduleStartMatch {
  readonly home: CardTeam;
  readonly away: CardTeam;
  /** Önceki haftadan ertelenmişse asıl haftası */
  readonly postponedFrom: number | null;
}

export interface ScheduleStartInput {
  readonly leagueName: string;
  readonly seasonNumber: number | null;
  readonly round: number;
  /** Kupada hafta yerine aşama ("ÇEYREK FİNAL · 1. MAÇ"); yoksa "N. HAFTA" */
  readonly roundLabel?: string;
  /** "20:00" */
  readonly deadline: string;
  readonly matches: readonly ScheduleStartMatch[];
  readonly rules: readonly string[];
}

const MATCH_ROW_H = 100;

export async function renderScheduleStartImage(input: ScheduleStartInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, input.matches.length);
  const H = 330 + 150 + 30 + 64 + rows * MATCH_ROW_H + 30 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: "SAAT AYARLAMA", chip: `${upper(input.leagueName)} · ${input.roundLabel ?? `${input.round}. HAFTA`}` });
  y = statusPanel(ctx, y + 10, `SON SAAT ${input.deadline}`, "Kaptanlar maç saatini bu saate kadar belirler (Türkiye saati)", true) + 30;

  y = sectionTitle(ctx, y, "Bu haftanın maçları");
  if (input.matches.length === 0) {
    text(ctx, "Bu hafta saat ayarlanacak maç yok", W / 2, y + MATCH_ROW_H / 2, { max: W - 200, weight: 600, px: 28, color: C.muted, align: "center" });
  }
  for (const [i, m] of input.matches.entries()) {
    const top = y + i * MATCH_ROW_H;
    chamfer(ctx, 50, top + 6, W - 100, MATCH_ROW_H - 12, 16, "diag");
    panel(ctx, top + 6, MATCH_ROW_H - 12, { stroke: m.postponedFrom !== null ? TONE.pending : C.line, lineWidth: 2 });
    const cy = top + MATCH_ROW_H / 2;
    await teamLogo(ctx, m.home, 76, cy - 34, 68, 68);
    text(ctx, m.home.name, 160, cy, { max: 330, weight: 700, px: 32, min: 20, color: C.white });
    await teamLogo(ctx, m.away, W - 76 - 68, cy - 34, 68, 68);
    text(ctx, m.away.name, W - 160, cy, { max: 330, weight: 700, px: 32, min: 20, color: C.white, align: "right" });
    if (m.postponedFrom === null) {
      slant(ctx, W / 2 - 55, cy - 22, 110, 44, 12);
      ctx.fillStyle = C.red;
      ctx.fill();
      text(ctx, "VS", W / 2, cy + 1, { max: 90, weight: 900, px: 30, color: C.white, align: "center" });
    } else {
      // ertelenen maç: VS yerine sarı, iki satırlı etiket (okunaklı; kullanıcı geri bildirimi 2026-09-26)
      slant(ctx, W / 2 - 110, cy - 32, 220, 64, 14);
      ctx.fillStyle = TONE.pending;
      ctx.fill();
      text(ctx, "ERTELENEN MAÇ", W / 2, cy - 11, { max: 190, weight: 900, px: 26, color: C.bg, align: "center" });
      text(ctx, `${m.postponedFrom}. HAFTADAN`, W / 2, cy + 15, { max: 190, weight: 700, px: 22, color: C.bg, align: "center" });
    }
  }
  y += rows * MATCH_ROW_H + 30;

  y = sectionTitle(ctx, y, "Nasıl işler");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Transfer dönemi

export interface TransferWindowTeam extends CardTeam {
  readonly rosterCount: number;
}

export interface TransferWindowInput {
  readonly leagueName: string;
  readonly seasonNumber: number | null;
  readonly open: boolean;
  readonly teams: readonly TransferWindowTeam[];
  readonly maxRoster: number;
  /** Açılışta gösterilen kısa kurallar (kapanışta boş) */
  readonly rules: readonly string[];
}

const TEAM_COLS = 4;
const TEAM_CELL_H = 230;

export async function renderTransferWindowImage(input: TransferWindowInput): Promise<Buffer> {
  ensureFonts();
  const teamRows = Math.max(1, Math.ceil(input.teams.length / TEAM_COLS));
  const rulesH = input.rules.length > 0 ? 30 + 64 + bulletsH(input.rules.length) : 0;
  const H = 330 + 150 + 30 + 64 + teamRows * TEAM_CELL_H + rulesH + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: "TRANSFER DÖNEMİ", chip: upper(input.leagueName) });
  y =
    statusPanel(
      ctx,
      y + 10,
      input.open ? "AÇILDI" : "KAPANDI",
      input.open ? "Kaptanlar transfer ve fesih yapabilir · yetkili onayıyla kadroya girilir" : "Transfer ve fesih kapandı · zorunlu işlemler için yetkiliye başvurun",
      input.open,
    ) + 30;

  y = sectionTitle(ctx, y, "Takımlar");
  const cellW = (W - 100 - (TEAM_COLS - 1) * 20) / TEAM_COLS;
  if (input.teams.length === 0) text(ctx, "Ligde takım yok", W / 2, y + 60, { max: W - 200, weight: 600, px: 28, color: C.muted, align: "center" });
  for (const [i, t] of input.teams.entries()) {
    const x = 50 + (i % TEAM_COLS) * (cellW + 20);
    const top = y + Math.floor(i / TEAM_COLS) * TEAM_CELL_H;
    chamfer(ctx, x, top, cellW, TEAM_CELL_H - 20, 18, "diag");
    panel(ctx, top, TEAM_CELL_H - 20, { stroke: C.line, lineWidth: 2 });
    await teamLogo(ctx, t, x + cellW / 2 - 55, top + 14, 110, 110);
    text(ctx, t.name, x + cellW / 2, top + 148, { max: cellW - 24, weight: 700, px: 28, min: 16, color: C.white, align: "center" });
    const full = t.rosterCount >= input.maxRoster;
    text(ctx, `KADRO ${t.rosterCount}/${input.maxRoster}${full ? " · DOLU" : ""}`, x + cellW / 2, top + 184, { max: cellW - 24, weight: 700, px: 22, color: full ? C.red : C.silver, align: "center" });
  }
  y += teamRows * TEAM_CELL_H;

  if (input.rules.length > 0) {
    y = sectionTitle(ctx, y + 30, "Kurallar");
    bullets(ctx, y, input.rules);
  }
  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Transfer / fesih kartı

export interface CardPlayer {
  readonly name: string;
  readonly gameId: string;
  readonly position: Position | null;
  readonly avatarPath: string | null;
}

export interface MoveCardInput {
  readonly leagueName: string | null;
  readonly seasonNumber: number | null;
  /** Başlık: "TRANSFER", "ZORUNLU TRANSFER", "FESİH", "ZORUNLU FESİH" */
  readonly title: string;
  /** transfer: oyuncu → takım; release: takım → oyuncu (serbest) */
  readonly direction: "in" | "out";
  readonly player: CardPlayer;
  readonly team: CardTeam;
  /** Durum şeridi */
  readonly status: { readonly text: string; readonly tone: Tone };
  /** Şeridin altındaki satırlar (ör. "Talep: X", "Sebep: …", "Kadro 3 kişi") */
  readonly lines: readonly string[];
  /** Alt bilgi etiketi (ör. "TRANSFER #12") */
  readonly tag: string;
}

export async function renderMoveCardImage(input: MoveCardInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 440 + 120 + input.lines.length * 44 + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  const y = await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.tag });

  // oyuncu ve takım blokları; ortada ok
  const top = y + 20;
  const playerCx = input.direction === "in" ? 280 : W - 280;
  const teamCx = input.direction === "in" ? W - 280 : 280;
  await avatar(ctx, input.player.avatarPath, input.player.name, playerCx, top + 140, 250, 8);
  text(ctx, input.player.name, playerCx, top + 318, { max: 420, weight: 900, px: 50, min: 26, color: C.white, align: "center" });
  const pos = input.player.position ? POSITIONS[input.player.position].label : "Mevki yok";
  text(ctx, `${input.player.gameId} · ${upper(pos)}`, playerCx, top + 368, { max: 420, weight: 600, px: 26, color: C.silver, align: "center" });

  chamfer(ctx, teamCx - 135, top + 5, 270, 270, 26);
  panel(ctx, top + 5, 270, { stroke: C.red, lineWidth: 3 });
  await teamLogo(ctx, input.team, teamCx - 115, top + 25, 230, 230);
  text(ctx, upper(input.team.name), teamCx, top + 318, { max: 420, weight: 900, px: 46, min: 24, color: C.white, align: "center" });
  text(ctx, input.direction === "in" ? "YENİ TAKIMI" : "AYRILDIĞI TAKIM", teamCx, top + 368, { max: 420, weight: 600, px: 26, color: C.silver, align: "center" });

  // ok: oyuncudan takıma (transfer) ya da takımdan oyuncuya (fesih)
  const ax = W / 2;
  const ay = top + 140;
  const dir = input.direction === "in" ? 1 : teamCx < playerCx ? 1 : -1;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.scale(dir, 1);
  ctx.fillStyle = C.red;
  ctx.beginPath();
  ctx.moveTo(-110, -22);
  ctx.lineTo(40, -22);
  ctx.lineTo(40, -52);
  ctx.lineTo(110, 0);
  ctx.lineTo(40, 52);
  ctx.lineTo(40, 22);
  ctx.lineTo(-110, 22);
  ctx.closePath();
  ctx.shadowColor = C.redGlow;
  ctx.shadowBlur = 30;
  ctx.fill();
  ctx.restore();

  // durum şeridi
  const sy = top + 420;
  chamfer(ctx, 50, sy, W - 100, 90, 22, "diag");
  ctx.fillStyle = TONE[input.status.tone];
  ctx.fill();
  text(ctx, upper(input.status.text), W / 2, sy + 46, { max: W - 180, weight: 900, px: 44, min: 24, color: C.white, align: "center" });
  for (const [i, l] of input.lines.entries()) {
    text(ctx, l, W / 2, sy + 130 + i * 44, { max: W - 160, weight: 600, px: 28, min: 18, color: C.silver, align: "center" });
  }
  footer(ctx, W, H, input.leagueName ?? "", input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Duyurular: sezon takımları, takım güncellemesi, takım geçir

export interface SeasonTeam extends CardTeam {
  /** Kaptan adları (C1, C2 sırasıyla) */
  readonly captains: readonly string[];
}

export interface SeasonTeamsInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly teams: readonly SeasonTeam[];
}

const SEASON_COLS = 3;
const SEASON_CELL_H = 300;

export async function renderSeasonTeamsImage(input: SeasonTeamsInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, Math.ceil(input.teams.length / SEASON_COLS));
  const H = 330 + 20 + rows * SEASON_CELL_H + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  const y = (await header(ctx, W, { kicker: `${input.seasonNumber}. SEZON`, title: "TAKIMLARI", chip: `${upper(input.leagueName)} · ${input.teams.length} TAKIM` })) + 20;
  const cellW = (W - 100 - (SEASON_COLS - 1) * 24) / SEASON_COLS;
  for (const [i, t] of input.teams.entries()) {
    const x = 50 + (i % SEASON_COLS) * (cellW + 24);
    const top = y + Math.floor(i / SEASON_COLS) * SEASON_CELL_H;
    chamfer(ctx, x, top, cellW, SEASON_CELL_H - 24, 22, "diag");
    panel(ctx, top, SEASON_CELL_H - 24, { stroke: C.red, lineWidth: 2 });
    await teamLogo(ctx, t, x + cellW / 2 - 75, top + 16, 150, 150);
    text(ctx, upper(t.name), x + cellW / 2, top + 196, { max: cellW - 30, weight: 900, px: 36, min: 18, color: C.white, align: "center" });
    const caps = t.captains.length > 0 ? t.captains.map((c, j) => `${j === 0 ? "C1" : "C2"} ${c}`).join(" · ") : "kaptan yok";
    text(ctx, caps, x + cellW / 2, top + 240, { max: cellW - 30, weight: 600, px: 24, min: 14, color: C.silver, align: "center" });
  }
  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

export interface TeamChangeInput {
  readonly leagueName: string | null;
  readonly seasonNumber: number | null;
  /** Başlık (ör. "TAKIM GÜNCELLEMESİ", "LİGE YENİ TAKIM") */
  readonly title: string;
  readonly chip: string;
  /** Solda soluk gösterilen eski/kapanan takım (yoksa yeni takım ortada tek başına) */
  readonly from: CardTeam | null;
  readonly to: CardTeam;
  /** Kırmızı şeritteki ana cümle */
  readonly headline: string;
  readonly lines: readonly string[];
}

export async function renderTeamChangeImage(input: TeamChangeInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 420 + 120 + input.lines.length * 44 + 190;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  const top = (await header(ctx, W, { kicker: "TYL", title: input.title, chip: input.chip })) + 20;
  const box = async (cx: number, team: CardTeam, faded: boolean, label: string) => {
    ctx.save();
    if (faded) ctx.globalAlpha = 0.45;
    chamfer(ctx, cx - 135, top, 270, 270, 26);
    panel(ctx, top, 270, { stroke: faded ? C.muted : C.red, lineWidth: 3 });
    await teamLogo(ctx, team, cx - 115, top + 20, 230, 230);
    text(ctx, upper(team.name), cx, top + 318, { max: 440, weight: 900, px: 46, min: 22, color: C.white, align: "center" });
    ctx.restore();
    text(ctx, label, cx, top + 366, { max: 440, weight: 600, px: 24, color: C.silver, align: "center" });
  };
  if (input.from) {
    await box(280, input.from, true, "AYRILAN");
    await box(W - 280, input.to, false, "YERİNE GELEN");
    ctx.save();
    ctx.translate(W / 2, top + 135);
    ctx.fillStyle = C.red;
    ctx.beginPath();
    ctx.moveTo(-110, -22);
    ctx.lineTo(40, -22);
    ctx.lineTo(40, -52);
    ctx.lineTo(110, 0);
    ctx.lineTo(40, 52);
    ctx.lineTo(40, 22);
    ctx.lineTo(-110, 22);
    ctx.closePath();
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 30;
    ctx.fill();
    ctx.restore();
  } else {
    await box(W / 2, input.to, false, "");
  }
  const sy = top + 410;
  chamfer(ctx, 50, sy, W - 100, 90, 22, "diag");
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, input.headline, W / 2, sy + 46, { max: W - 180, weight: 700, px: 36, min: 20, color: C.white, align: "center" });
  for (const [i, l] of input.lines.entries()) text(ctx, l, W / 2, sy + 130 + i * 44, { max: W - 160, weight: 600, px: 28, min: 18, color: C.silver, align: "center" });
  footer(ctx, W, H, input.leagueName ?? "", input.seasonNumber);
  return canvas.toBuffer("image/png");
}
