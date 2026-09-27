// Fikstür ve puan tablosu görselleri: TYL görsel diliyle (gorsel/tyl.ts) koddan çizilir; şablon dosyası yoktur.
// Görsel yüksekliği satır sayısına göre uzar (az maçlı haftada boş yuva kalmaz). Fikstürde skor yazılmaz.
// Saf çizim: Discord'a ve veritabanına bağımlı değil.

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import type { Match } from "../db/matches.ts";
import { C, background, ensureFonts, footer, header, hexCell, panel, shield, slant, teamLogo, text, upper } from "../gorsel/tyl.ts";
import type { StandingRow } from "./standings.ts";

export interface ImageTeam {
  readonly id: number;
  readonly name: string;
  /** Diskteki tam yol; yoksa/okunamazsa baş harf rozeti çizilir. */
  readonly logoPath: string | null;
}
export type ImageTeamMap = ReadonlyMap<number, ImageTeam>;

const W = 1200;

// ---------------------------------------------------------------- Fikstür (bir hafta)

export interface WeekImageInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly round: number;
  readonly totalRounds: number;
  readonly matches: readonly Match[];
  /** Bu hafta bay geçen takımlar */
  readonly byes: readonly number[];
  readonly teams: ImageTeamMap;
}

/** Görsele sığan en fazla maç + bay satırı (16 takımlı lig = 8 maç). */
export const FIXTURE_SLOTS = 8;
/** Görsele sığan en fazla takım satırı. */
export const STANDINGS_ROWS = 16;

const FX = { rowH: 124, gap: 22, tagW: 74, logo: 118, vsW: 104, pad: 40, inner: 12 } as const;

/** Bir maç satırı: sıra etiketi · ev logosu · ev adı · VS · deplasman adı · deplasman logosu. `away` null → bay. */
async function fixtureRow(ctx: SKRSContext2D, y: number, n: number, home: ImageTeam | undefined, homeName: string, away: ImageTeam | undefined | null, awayName: string): Promise<void> {
  const { rowH: h, tagW, logo, vsW, pad, inner } = FX;
  const nameW = (W - pad * 2 - tagW - logo * 2 - vsW - inner * 4) / 2;
  let x = pad;

  // sıra etiketi (kırmızı paralelkenar)
  slant(ctx, x, y + 14, tagW, h - 28, 14);
  ctx.fillStyle = C.red;
  ctx.fill();
  text(ctx, String(n), x + tagW / 2, y + h / 2, { max: tagW - 20, weight: 900, px: 64, color: C.white, align: "center" });
  x += tagW + inner;

  // ev logosu (kalkan)
  const logoBox = async (lx: number, team: ImageTeam | undefined | null) => {
    shield(ctx, lx, y, logo, h);
    panel(ctx, y, h, { hot: true });
    if (team !== null) await teamLogo(ctx, team, lx + 12, y + 10, logo - 24, h - 36);
  };
  await logoBox(x, home);
  x += logo + inner;

  // ev adı: sağa sivrilen panel
  const nameL = x;
  ctx.beginPath();
  ctx.moveTo(nameL + 14, y + 8);
  ctx.lineTo(nameL + nameW - 26, y + 8);
  ctx.lineTo(nameL + nameW, y + h / 2);
  ctx.lineTo(nameL + nameW - 26, y + h - 8);
  ctx.lineTo(nameL + 14, y + h - 8);
  ctx.lineTo(nameL, y + h - 22);
  ctx.lineTo(nameL, y + 22);
  ctx.closePath();
  panel(ctx, y, h);
  text(ctx, upper(homeName), nameL + nameW / 2 - 6, y + h / 2 + 2, { max: nameW - 60, weight: 700, px: 50, min: 26, color: C.white, align: "center" });
  x += nameW;

  // VS
  const vx = x + inner;
  hexCell(ctx, vx, y + 22, vsW - inner * 2 + 24, h - 44);
  ctx.fillStyle = "#222226";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#3a3a40";
  ctx.stroke();
  text(ctx, away === null ? "BAY" : "VS", vx + (vsW - inner * 2 + 24) / 2, y + h / 2 + 2, { max: vsW - 20, weight: 900, px: 46, color: C.red, align: "center" });
  x += vsW;

  // deplasman adı: sola sivrilen panel
  const nameR = x;
  ctx.beginPath();
  ctx.moveTo(nameR, y + h / 2);
  ctx.lineTo(nameR + 26, y + 8);
  ctx.lineTo(nameR + nameW - 14, y + 8);
  ctx.lineTo(nameR + nameW, y + 22);
  ctx.lineTo(nameR + nameW, y + h - 22);
  ctx.lineTo(nameR + nameW - 14, y + h - 8);
  ctx.lineTo(nameR + 26, y + h - 8);
  ctx.closePath();
  panel(ctx, y, h, away === null ? { stroke: C.line } : {});
  if (away !== null) text(ctx, upper(awayName), nameR + nameW / 2 + 6, y + h / 2 + 2, { max: nameW - 60, weight: 700, px: 50, min: 26, color: C.white, align: "center" });
  else text(ctx, "BU HAFTA MAÇI YOK", nameR + nameW / 2 + 6, y + h / 2 + 2, { max: nameW - 60, weight: 600, px: 34, color: C.muted, align: "center" });
  x += nameW + inner;

  await logoBox(x, away);
}

/** Haftanın fikstürü: başlık + her maç için satır (+ bay satırları). Skor yazılmaz. Fazlası sığmaz (ilk 8). */
export async function renderWeekImage(input: WeekImageInput): Promise<Buffer> {
  ensureFonts();
  const rows = Math.max(1, Math.min(FIXTURE_SLOTS, input.matches.length + input.byes.length));
  const top = 330;
  const H = top + rows * (FX.rowH + FX.gap) - FX.gap + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: "FİKSTÜRÜ", chip: `${upper(input.leagueName)} · ${input.round}. HAFTA` });

  let i = 0;
  for (const m of input.matches.slice(0, FIXTURE_SLOTS)) {
    const home = input.teams.get(m.homeTeamId);
    const away = input.teams.get(m.awayTeamId);
    await fixtureRow(ctx, top + i * (FX.rowH + FX.gap), i + 1, home, home?.name ?? `#${m.homeTeamId}`, away, away?.name ?? `#${m.awayTeamId}`);
    i += 1;
  }
  for (const id of input.byes) {
    if (i >= FIXTURE_SLOTS) break;
    const team = input.teams.get(id);
    await fixtureRow(ctx, top + i * (FX.rowH + FX.gap), i + 1, team, team?.name ?? `#${id}`, null, "");
    i += 1;
  }
  if (i === 0) text(ctx, "Bu hafta maç yok", W / 2, top + FX.rowH / 2, { max: W - 100, weight: 600, px: 44, color: C.muted, align: "center" });

  footer(ctx, W, H, `${input.round} / ${input.totalRounds}. hafta`, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Puan tablosu

export interface StandingsImageInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly playedRounds: number;
  readonly totalRounds: number;
  readonly rows: readonly StandingRow[];
  readonly teams: ImageTeamMap;
}

const ST = { rowH: 72, gap: 12, pad: 40, rankW: 64, logo: 60, cellW: 78, cellGap: 8, headH: 54 } as const;
const ST_COLS = [
  { key: "O", label: "O", get: (r: StandingRow) => String(r.played) },
  { key: "G", label: "G", get: (r: StandingRow) => String(r.won) },
  { key: "B", label: "B", get: (r: StandingRow) => String(r.drawn) },
  { key: "M", label: "M", get: (r: StandingRow) => String(r.lost) },
  { key: "AV", label: "AV", get: (r: StandingRow) => (r.goalDiff > 0 ? `+${r.goalDiff}` : String(r.goalDiff)) },
  { key: "P", label: "PUAN", get: (r: StandingRow) => String(r.points) },
] as const;

/** Puan tablosu: başlık + sütun başlıkları + her takım için sıra, logo, ad, O G B M AV PUAN. Fazlası sığmaz (ilk 16). */
export async function renderStandingsImage(input: StandingsImageInput): Promise<Buffer> {
  ensureFonts();
  const rows = input.rows.slice(0, STANDINGS_ROWS);
  const top = 330;
  const bodyTop = top + ST.headH + ST.gap;
  const H = bodyTop + Math.max(1, rows.length) * (ST.rowH + ST.gap) - ST.gap + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  const chip = input.playedRounds > 0 ? `${upper(input.leagueName)} · ${input.playedRounds}. HAFTA SONU` : `${upper(input.leagueName)} · SEZON BAŞI`;
  await header(ctx, W, { kicker: "TYL", title: "PUAN DURUMU", chip });

  // Sütun yerleşimi: sağdan sola hücreler, ad paneli kalan alan
  const cellsW = ST_COLS.length * ST.cellW + (ST_COLS.length - 1) * ST.cellGap;
  const cellsX = W - ST.pad - cellsW;
  const nameX = ST.pad + ST.rankW + 10;
  const nameW = cellsX - 12 - nameX;
  const cellX = (i: number) => cellsX + i * (ST.cellW + ST.cellGap);

  // başlık satırı
  hexCell(ctx, ST.pad, top, ST.rankW, ST.headH);
  panel(ctx, top, ST.headH);
  text(ctx, "#", ST.pad + ST.rankW / 2, top + ST.headH / 2 + 2, { max: 40, weight: 700, px: 30, color: C.red, align: "center" });
  hexCell(ctx, nameX, top, nameW, ST.headH);
  panel(ctx, top, ST.headH);
  text(ctx, "TAKIM", nameX + nameW / 2, top + ST.headH / 2 + 2, { max: nameW, weight: 700, px: 30, color: C.red, align: "center" });
  for (const [i, col] of ST_COLS.entries()) {
    hexCell(ctx, cellX(i), top, ST.cellW, ST.headH);
    panel(ctx, top, ST.headH);
    text(ctx, col.label, cellX(i) + ST.cellW / 2, top + ST.headH / 2 + 2, { max: ST.cellW - 24, weight: 700, px: 28, color: C.red, align: "center" });
  }

  for (const [i, row] of rows.entries()) {
    const y = bodyTop + i * (ST.rowH + ST.gap);
    const cy = y + ST.rowH / 2;
    const leader = i === 0 && row.played > 0;
    // sıra: kırmızı kalkan
    shield(ctx, ST.pad + 6, y, ST.rankW - 12, ST.rowH);
    ctx.fillStyle = C.red;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ff4a52";
    ctx.stroke();
    text(ctx, String(i + 1), ST.pad + ST.rankW / 2, cy - 4, { max: ST.rankW - 20, weight: 900, px: 40, color: C.white, align: "center" });
    // takım paneli: logo + ad
    hexCell(ctx, nameX, y, nameW, ST.rowH);
    panel(ctx, y, ST.rowH, leader ? { hot: true, lineWidth: 4 } : {});
    const team = input.teams.get(row.teamId);
    await teamLogo(ctx, team, nameX + 34, y + (ST.rowH - ST.logo) / 2, ST.logo, ST.logo);
    text(ctx, upper(team?.name ?? `#${row.teamId}`), nameX + 34 + ST.logo + 20, cy + 2, { max: nameW - ST.logo - 100, weight: 700, px: 40, min: 24, color: C.white });
    // sayı hücreleri
    for (const [c, col] of ST_COLS.entries()) {
      hexCell(ctx, cellX(c), y, ST.cellW, ST.rowH);
      const isPoints = col.key === "P";
      panel(ctx, y, ST.rowH, isPoints ? { hot: true } : {});
      text(ctx, col.get(row), cellX(c) + ST.cellW / 2, cy + 2, { max: ST.cellW - 24, weight: isPoints ? 900 : 700, px: isPoints ? 42 : 38, color: isPoints ? C.white : C.silver, align: "center" });
    }
  }
  if (rows.length === 0) text(ctx, "Henüz takım yok", W / 2, bodyTop + ST.rowH / 2, { max: W - 100, weight: 600, px: 40, color: C.muted, align: "center" });

  footer(ctx, W, H, `${input.playedRounds} / ${input.totalRounds} hafta oynandı`, input.seasonNumber);
  return canvas.toBuffer("image/png");
}

// ---------------------------------------------------------------- Takım hakları (canlı)

export interface RightsRow {
  readonly teamId: number;
  /** Bu devrede kalan hükmen / erteleme hakkı */
  readonly forfeitLeft: number;
  readonly postponeLeft: number;
}

export interface RightsImageInput {
  readonly leagueName: string;
  readonly seasonNumber: number;
  readonly half: 1 | 2;
  /** Devre başına hak (hükmen ve erteleme ayrı ayrı) */
  readonly perHalf: number;
  readonly rows: readonly RightsRow[];
  readonly teams: ImageTeamMap;
}

const RT = { cellW: 300, pip: 34, pipGap: 12 } as const;

/** Hak hücresi: kalan kadar kırmızı, kullanılan kadar sönük kutucuk + "2 / 3". */
function rightsCell(ctx: SKRSContext2D, x: number, y: number, left: number, per: number): void {
  hexCell(ctx, x, y, RT.cellW, ST.rowH);
  panel(ctx, y, ST.rowH, left === 0 ? { stroke: C.line } : {});
  const pipsX = x + 40;
  for (let i = 0; i < per; i++) {
    slant(ctx, pipsX + i * (RT.pip + RT.pipGap), y + (ST.rowH - RT.pip) / 2, RT.pip, RT.pip, 8);
    ctx.fillStyle = i < left ? C.red : C.line;
    ctx.fill();
  }
  const numX = pipsX + per * (RT.pip + RT.pipGap) + 10;
  text(ctx, `${left} / ${per}`, (numX + x + RT.cellW - 16) / 2, y + ST.rowH / 2 + 2, { max: x + RT.cellW - 16 - numX, weight: 900, px: 36, min: 20, color: left === 0 ? C.muted : C.white, align: "center" });
}

/** Takımların bu devrede kalan hükmen ve erteleme hakları; puan tablosu satır düzeninde. */
export async function renderRightsImage(input: RightsImageInput): Promise<Buffer> {
  ensureFonts();
  const rows = input.rows.slice(0, STANDINGS_ROWS);
  const top = 330;
  const bodyTop = top + ST.headH + ST.gap;
  const H = bodyTop + Math.max(1, rows.length) * (ST.rowH + ST.gap) - ST.gap + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  await header(ctx, W, { kicker: "TYL", title: "TAKIM HAKLARI", chip: `${upper(input.leagueName)} · ${input.half}. DEVRE` });

  const cellX = [W - ST.pad - RT.cellW * 2 - ST.cellGap, W - ST.pad - RT.cellW];
  const nameX = ST.pad;
  const nameW = cellX[0]! - 12 - nameX;
  hexCell(ctx, nameX, top, nameW, ST.headH);
  panel(ctx, top, ST.headH);
  text(ctx, "TAKIM", nameX + nameW / 2, top + ST.headH / 2 + 2, { max: nameW, weight: 700, px: 30, color: C.red, align: "center" });
  for (const [i, label] of ["KALAN HÜKMEN", "KALAN ERTELEME"].entries()) {
    hexCell(ctx, cellX[i]!, top, RT.cellW, ST.headH);
    panel(ctx, top, ST.headH);
    text(ctx, label, cellX[i]! + RT.cellW / 2, top + ST.headH / 2 + 2, { max: RT.cellW - 24, weight: 700, px: 28, color: C.red, align: "center" });
  }

  for (const [i, row] of rows.entries()) {
    const y = bodyTop + i * (ST.rowH + ST.gap);
    hexCell(ctx, nameX, y, nameW, ST.rowH);
    panel(ctx, y, ST.rowH);
    const team = input.teams.get(row.teamId);
    await teamLogo(ctx, team, nameX + 40, y + (ST.rowH - ST.logo) / 2, ST.logo, ST.logo);
    text(ctx, upper(team?.name ?? `#${row.teamId}`), nameX + 40 + ST.logo + 20, y + ST.rowH / 2 + 2, { max: nameW - ST.logo - 100, weight: 700, px: 38, min: 22, color: C.white });
    rightsCell(ctx, cellX[0]!, y, row.forfeitLeft, input.perHalf);
    rightsCell(ctx, cellX[1]!, y, row.postponeLeft, input.perHalf);
  }
  if (rows.length === 0) text(ctx, "Henüz takım yok", W / 2, bodyTop + ST.rowH / 2, { max: W - 100, weight: 600, px: 40, color: C.muted, align: "center" });

  footer(ctx, W, H, `Devre başına ${input.perHalf} hükmen + ${input.perHalf} erteleme hakkı`, input.seasonNumber);
  return canvas.toBuffer("image/png");
}
