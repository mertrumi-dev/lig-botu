// Hazırlık Maçı görselleri (2026-10-08): "rakip aranıyor" kartı ve "eşleşti" kartı. TYL görsel diliyle koddan çizilir.
// Şifre görselde YAZMAZ (kullanıcı kararı: şifre yalnızca DM'den); kartta "DM'DE" yazar. Saf çizim, veritabanı yok.

import { createCanvas } from "@napi-rs/canvas";
import { bullets, bulletsH, sectionTitle, statusPanel } from "./duyuru.ts";
import { C, background, chamfer, ensureFonts, footer, header, panel, slant, text, upper } from "./tyl.ts";

const W = 1200;

export interface ScrimSearchImageInput {
  readonly teamName: string;
  readonly rules: readonly string[];
}

/** Hazırlık kanalına düşen "RAKİP ARANIYOR" kartı. */
export async function renderScrimSearchImage(input: ScrimSearchImageInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 150 + 40 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: "HAZIRLIK MAÇI", chip: "RAKİP ARANIYOR" });
  y = statusPanel(ctx, y + 10, upper(input.teamName), "rakip arıyor", true) + 40;
  y = sectionTitle(ctx, y, "Rakip olmak için");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, "Hazırlık Maçı", null);
  return canvas.toBuffer("image/png");
}

export interface ScrimMatchImageInput {
  readonly matchId: number;
  readonly hostTeam: string;
  readonly guestTeam: string;
  readonly hostName: string;
  readonly guestName: string;
  readonly roomName: string;
  readonly rules: readonly string[];
}

/** Eşleşme kartı: iki takım, ortada VS, oda adı; şifre "DM'DE". */
export async function renderScrimMatchImage(input: ScrimMatchImageInput): Promise<Buffer> {
  ensureFonts();
  const teamH = 200;
  const roomH = 150;
  const H = 330 + teamH + 30 + roomH + 30 + 64 + bulletsH(input.rules.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H);
  let y = await header(ctx, W, { kicker: "TYL", title: "HAZIRLIK MAÇI", chip: `EŞLEŞTİ · #${input.matchId}` });

  const colW = (W - 100 - 120) / 2;
  for (const [i, [team, who, role]] of ([[input.hostTeam, input.hostName, "ODA KURUCU"], [input.guestTeam, input.guestName, "RAKİP"]] as const).entries()) {
    const x = 50 + i * (colW + 120);
    chamfer(ctx, x, y, colW, teamH, 24, "diag");
    panel(ctx, y, teamH, { hot: i === 0, stroke: C.red, lineWidth: 3 });
    text(ctx, role, x + colW / 2, y + 42, { max: colW - 40, weight: 700, px: 24, color: C.silver, align: "center" });
    text(ctx, upper(team), x + colW / 2, y + 108, { max: colW - 40, weight: 900, px: 60, min: 26, color: C.white, align: "center" });
    text(ctx, who, x + colW / 2, y + 162, { max: colW - 40, weight: 600, px: 26, min: 18, color: C.muted, align: "center" });
  }
  // ortadaki VS
  slant(ctx, W / 2 - 46, y + teamH / 2 - 26, 92, 52, 14);
  ctx.fillStyle = C.white;
  ctx.fill();
  text(ctx, "VS", W / 2, y + teamH / 2 + 1, { max: 76, weight: 900, px: 32, color: C.bg, align: "center" });
  y += teamH + 30;

  // oda bilgisi: ad görünür, şifre yalnızca DM'de
  chamfer(ctx, 50, y, W - 100, roomH, 26, "diag");
  panel(ctx, y, roomH, { hot: true, stroke: C.red, lineWidth: 3 });
  const halfW = (W - 100) / 2;
  for (const [i, [k, v]] of ([["ODA ADI", input.roomName], ["ŞİFRE", "DM'DE"]] as const).entries()) {
    const cx = 50 + halfW * i + halfW / 2;
    text(ctx, k, cx, y + 44, { max: halfW - 60, weight: 700, px: 24, color: C.silver, align: "center" });
    text(ctx, v, cx, y + 100, { max: halfW - 60, weight: 900, px: 50, min: 24, color: C.white, align: "center" });
  }
  y += roomH + 30;
  y = sectionTitle(ctx, y, "Nasıl devam edilir");
  bullets(ctx, y, input.rules);
  footer(ctx, W, H, "Hazırlık Maçı", null);
  return canvas.toBuffer("image/png");
}
