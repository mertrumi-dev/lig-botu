// Günün maçları kartı (kullanıcı isteği 2026-09-26: "TYL logosu, iki takımın logosu ve adı, ortada maç saati, altta kadrolar").
// TYL görsel diliyle (gorsel/tyl.ts) koddan çizilir. Kesinleşen saatte ortada saat, ertelenen maçta "ERTELENDİ".
// Yükseklik kadro uzunluğuna göre hesaplanır. Logo yolları çağırandan gelir (veritabanı bilgisi burada yok). Saf çizim.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { POSITIONS, type Position } from "../kayit/positions.ts";
import { C, background, chamfer, ensureFonts, footer, header, panel, slant, teamLogo, text, upper } from "./tyl.ts";

export interface MatchDayPlayer {
  readonly name: string;
  readonly position: Position | null;
  /** c1 / c2 kaptan, player oyuncu */
  readonly role: "c1" | "c2" | "player";
}

export interface MatchDayTeam {
  readonly name: string;
  /** Logonun diskteki tam yolu (yoksa baş harf rozeti) */
  readonly logoPath: string | null;
  readonly roster: readonly MatchDayPlayer[];
}

export type MatchDayStatus =
  | { readonly kind: "time"; readonly time: string; readonly note: string | null }
  | { readonly kind: "postponed"; readonly byTeamName: string };

export interface MatchDayInput {
  readonly leagueName: string;
  readonly seasonNumber: number | null;
  readonly round: number;
  /** Kupada hafta yerine aşama; yoksa "N. HAFTA" */
  readonly roundLabel?: string;
  readonly home: MatchDayTeam;
  readonly away: MatchDayTeam;
  readonly status: MatchDayStatus;
}

const W = 1200;
const ROW_H = 60;
const VS_TOP = 350;
const VS_H = 400;

/** Kadro paneli: başlık şeridi + mevki etiketi, isim, kaptan rozeti satırları. */
function rosterPanel(ctx: SKRSContext2D, x: number, y: number, w: number, rows: number, team: MatchDayTeam): void {
  const h = 70 + rows * ROW_H + 16;
  chamfer(ctx, x, y, w, h, 22, "diag");
  panel(ctx, y, h, { stroke: C.line, lineWidth: 2 });
  // başlık şeridi
  slant(ctx, x + 20, y + 16, w - 40, 44, 12);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, `${upper(team.name)} KADROSU`, x + w / 2, y + 39, { max: w - 80, weight: 700, px: 26, color: C.white, align: "center" });
  if (team.roster.length === 0) {
    text(ctx, "Kadro bilgisi yok", x + w / 2, y + 70 + ROW_H / 2, { max: w - 60, weight: 600, px: 26, color: C.muted, align: "center" });
    return;
  }
  for (const [i, p] of team.roster.entries()) {
    const cy = y + 70 + i * ROW_H + ROW_H / 2;
    if (i > 0) {
      ctx.fillStyle = C.line;
      ctx.fillRect(x + 24, cy - ROW_H / 2, w - 48, 1);
    }
    // mevki etiketi
    const pos = p.position ? POSITIONS[p.position].short : "—";
    chamfer(ctx, x + 24, cy - 17, 72, 34, 8, "diag");
    ctx.fillStyle = p.position === "gk" ? C.redDark : C.panelHi;
    ctx.fill();
    ctx.strokeStyle = p.position ? C.red : C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, pos, x + 60, cy + 1, { max: 64, weight: 700, px: 22, color: C.white, align: "center" });
    const captain = p.role !== "player";
    text(ctx, p.name, x + 114, cy + 1, { max: w - 114 - (captain ? 90 : 30), weight: 600, px: 30, color: C.white });
    if (captain) {
      const bx = x + w - 80;
      slant(ctx, bx, cy - 15, 56, 30, 8);
      ctx.fillStyle = C.red;
      ctx.fill();
      text(ctx, p.role === "c1" ? "C1" : "C2", bx + 28, cy + 1, { max: 48, weight: 900, px: 20, color: C.white, align: "center" });
    }
  }
}

/** Takım bloğu: çerçeveli logo kutusu + altında ad. */
async function teamBlock(ctx: SKRSContext2D, cx: number, team: MatchDayTeam): Promise<void> {
  const box = 250;
  const x = cx - box / 2;
  const y = VS_TOP + 10;
  chamfer(ctx, x, y, box, box, 26);
  panel(ctx, y, box, { stroke: C.red, lineWidth: 3 });
  await teamLogo(ctx, team, x + 18, y + 18, box - 36, box - 36);
  text(ctx, upper(team.name), cx, y + box + 52, { max: 380, weight: 900, px: 50, min: 26, color: C.white, align: "center" });
}

/** Ortadaki saat / erteleme paneli. */
function centerPanel(ctx: SKRSContext2D, status: MatchDayStatus): void {
  const w = 300;
  const h = 230;
  const x = W / 2 - w / 2;
  const y = VS_TOP + 20;
  chamfer(ctx, x, y, w, h, 28);
  if (status.kind === "time") {
    panel(ctx, y, h, { hot: true, stroke: C.red, lineWidth: 4 });
    text(ctx, "MAÇ SAATİ", W / 2, y + 42, { max: w - 40, weight: 700, px: 30, color: C.silver, align: "center" });
    ctx.save();
    ctx.shadowColor = C.redGlow;
    ctx.shadowBlur = 30;
    text(ctx, status.time, W / 2, y + 122, { max: w - 30, weight: 900, px: 118, color: C.white, align: "center" });
    ctx.restore();
    text(ctx, "TÜRKİYE SAATİ", W / 2, y + 196, { max: w - 40, weight: 600, px: 22, color: C.muted, align: "center" });
    if (status.note) text(ctx, status.note, W / 2, y + h + 34, { max: 520, weight: 600, px: 24, color: C.silver, align: "center" });
  } else {
    panel(ctx, y, h, { stroke: C.muted, lineWidth: 4 });
    text(ctx, "ERTELENDİ", W / 2, y + 100, { max: w - 30, weight: 900, px: 70, color: C.white, align: "center" });
    text(ctx, "sıradaki hafta oynanır", W / 2, y + 160, { max: w - 40, weight: 600, px: 24, color: C.silver, align: "center" });
    text(ctx, `${status.byTeamName} tarafından`, W / 2, y + h + 34, { max: 520, weight: 600, px: 24, color: C.silver, align: "center" });
  }
  // "VS" rozeti panelin üstünde
  slant(ctx, W / 2 - 50, y - 26, 100, 44, 12);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, "VS", W / 2, y - 3, { max: 80, weight: 900, px: 32, color: C.white, align: "center" });
}

export async function renderMatchDayImage(input: MatchDayInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, input.home.roster.length, input.away.roster.length);
  const rosterTop = VS_TOP + VS_H + 40;
  const rosterH = 70 + rows * ROW_H + 16;
  const H = rosterTop + rosterH + 150;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: VS_TOP + VS_H / 2, h: 520 } });
  await header(ctx, W, { kicker: "TYL", title: input.status.kind === "time" ? "GÜNÜN MAÇI" : "MAÇ ERTELENDİ", chip: `${upper(input.leagueName)} · ${input.roundLabel ?? `${input.round}. HAFTA`}` });

  await teamBlock(ctx, 230, input.home);
  await teamBlock(ctx, W - 230, input.away);
  centerPanel(ctx, input.status);

  const colW = (W - 100 - 30) / 2;
  rosterPanel(ctx, 50, rosterTop, colW, rows, input.home);
  rosterPanel(ctx, 50 + colW + 30, rosterTop, colW, rows, input.away);

  footer(ctx, W, H, input.leagueName, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
