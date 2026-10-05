// FIFA tarzı oyuncu kartı görseli (kullanıcı isteği 2026-10-05). TYL zemini (siyah, kırmızı parıltı, logo filigranı) üstünde
// dereceye göre renklenen kalkan biçimli kart: solda genel reyting + mevki + takım logosu, sağda oyuncu fotoğrafı (Discord avatarı;
// yoksa baş harfler), altında isim, iki sütun altı özellik ve sezon özeti. Saf çizim: veritabanına ve Discord'a bağımlı değil.

import { createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { POSITIONS, type Position } from "../kayit/positions.ts";
import { ATTR_KEYS, ATTR_LABELS, tierLabel, type AttrKey, type CardTier } from "../kart/rating.ts";
import { C, background, brandLogo, drawImageContain, ensureFonts, initials, teamLogo, text, upper } from "./tyl.ts";

const W = 1080;
const H = 1500;
// Kartın dış kutusu
const CX = 150;
const CY = 70;
const CW = W - CX * 2;
const CH = 1330;

interface TierStyle {
  /** Kart zemini (yukarıdan aşağı) */
  readonly fill: readonly [string, string, string];
  /** Kenar ve süs çizgileri */
  readonly edge: string;
  /** Ana yazı rengi (reyting, isim, özellik sayıları) */
  readonly ink: string;
  /** İkincil yazı (özellik etiketleri, alt satır) */
  readonly soft: string;
  readonly glow: string;
}

const TIER_STYLE: Record<CardTier, TierStyle> = {
  bronz: { fill: ["#b9814f", "#8a5a33", "#4a2c16"], edge: "#e2a978", ink: "#fff4e8", soft: "#f1cfae", glow: "rgba(226, 169, 120, 0.35)" },
  gumus: { fill: ["#eeeef1", "#b4b4bb", "#6c6c74"], edge: "#ffffff", ink: "#16161a", soft: "#3a3a42", glow: "rgba(255, 255, 255, 0.3)" },
  altin: { fill: ["#f6df8a", "#d9a935", "#8a6110"], edge: "#fff1b8", ink: "#2a1d02", soft: "#5a4106", glow: "rgba(246, 210, 110, 0.4)" },
  elit: { fill: ["#3a0508", "#160204", "#050505"], edge: C.red, ink: C.white, soft: C.silver, glow: C.redGlow },
};

export interface PlayerCardImageInput {
  readonly name: string;
  readonly position: Position | null;
  readonly overall: number;
  readonly tier: CardTier;
  readonly attrs: Readonly<Record<AttrKey, number>>;
  readonly team: { readonly name: string; readonly logoPath: string | null } | null;
  readonly leagueName: string | null;
  readonly seasonNumber: number | null;
  /** Oyuncu fotoğrafı (Discord avatarı, PNG/JPG baytları); yoksa baş harfler */
  readonly photo: Buffer | null;
  readonly summary: { readonly matches: number; readonly goals: number; readonly assists: number; readonly cleanSheets: number };
}

/** Kalkan biçimli kart yolu: üstte ortası çukur kenar, yanlarda pah, altta sivri uç. */
function cardPath(ctx: SKRSContext2D, x: number, y: number, w: number, h: number): void {
  const c = w * 0.09; // üst köşe pahı
  const dip = h * 0.025; // üst kenarın ortadaki çukuru
  const tip = h * 0.09; // alt uç yüksekliği
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w * 0.36, y);
  ctx.quadraticCurveTo(x + w / 2, y + dip * 2, x + w * 0.64, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - tip);
  ctx.lineTo(x + w / 2, y + h);
  ctx.lineTo(x, y + h - tip);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

async function photoImage(photo: Buffer | null): Promise<Image | null> {
  if (!photo) return null;
  try {
    return await loadImage(photo);
  } catch {
    return null;
  }
}

/** Fotoğraf alanı: resim kutuyu "cover" doldurur, kenarı kart renginde. Fotoğraf yoksa büyük baş harfler. */
async function drawPhoto(ctx: SKRSContext2D, input: PlayerCardImageInput, st: TierStyle, x: number, y: number, w: number, h: number): Promise<void> {
  const img = await photoImage(input.photo);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 36);
  ctx.clip();
  if (img) {
    const s = Math.max(w / img.width, h / img.height);
    ctx.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s);
  } else {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, "rgba(0, 0, 0, 0.18)");
    g.addColorStop(1, "rgba(0, 0, 0, 0.05)");
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    text(ctx, initials(input.name), x + w / 2, y + h * 0.48, { max: w * 0.85, weight: 900, px: Math.round(h * 0.42), color: st.ink, align: "center" });
  }
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 36);
  ctx.lineWidth = 4;
  ctx.strokeStyle = st.edge;
  ctx.stroke();
}

export async function renderPlayerCardImage(input: PlayerCardImageInput): Promise<Buffer> {
  ensureFonts();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: H / 2, h: H * 0.7 } });
  const st = TIER_STYLE[input.tier];

  // ---- kart gövdesi
  ctx.save();
  ctx.shadowColor = st.glow;
  ctx.shadowBlur = 70;
  cardPath(ctx, CX, CY, CW, CH);
  const g = ctx.createLinearGradient(CX, CY, CX + CW * 0.4, CY + CH);
  g.addColorStop(0, st.fill[0]);
  g.addColorStop(0.55, st.fill[1]);
  g.addColorStop(1, st.fill[2]);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();

  // parlak çapraz şerit + ince doku + logo filigranı (kartın içine kırpılı)
  ctx.save();
  cardPath(ctx, CX, CY, CW, CH);
  ctx.clip();
  const shine = ctx.createLinearGradient(CX, CY, CX + CW, CY + CH * 0.5);
  shine.addColorStop(0, "rgba(255, 255, 255, 0)");
  shine.addColorStop(0.45, "rgba(255, 255, 255, 0.16)");
  shine.addColorStop(0.55, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = shine;
  ctx.fillRect(CX, CY, CW, CH);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
  ctx.lineWidth = 2;
  for (let x = CX - CH; x < CX + CW; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, CY + CH);
    ctx.lineTo(x + CH, CY);
    ctx.stroke();
  }
  const logo = await brandLogo();
  if (logo) {
    const lh = CH * 0.42;
    const lw = (logo.width * lh) / logo.height;
    ctx.globalAlpha = 0.08;
    ctx.drawImage(logo, CX + (CW - lw) / 2, CY + CH * 0.52, lw, lh);
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // kenar: dış kalın + iç ince çizgi
  cardPath(ctx, CX, CY, CW, CH);
  ctx.lineWidth = 8;
  ctx.strokeStyle = st.edge;
  ctx.stroke();
  cardPath(ctx, CX + 22, CY + 22, CW - 44, CH - 44);
  ctx.lineWidth = 2;
  ctx.strokeStyle = st.edge;
  ctx.globalAlpha = 0.55;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // ---- sol sütun: genel reyting, mevki, takım logosu, lig logosu
  const colX = CX + 60;
  const colW = 200;
  const ccx = colX + colW / 2;
  text(ctx, String(input.overall), ccx, CY + 190, { max: colW + 20, weight: 900, px: 190, color: st.ink, align: "center" });
  text(ctx, input.position ? POSITIONS[input.position].short : "—", ccx, CY + 320, { max: colW, weight: 700, px: 72, color: st.ink, align: "center" });
  ctx.fillStyle = st.edge;
  ctx.fillRect(ccx - 60, CY + 372, 120, 4);
  // takım logosu, altında lig logosu; takımsız oyuncuda lig logosu takımın yerine geçer
  if (input.team) {
    await teamLogo(ctx, input.team, ccx - 62, CY + 395, 124, 124);
    if (logo) {
      ctx.fillStyle = st.edge;
      ctx.fillRect(ccx - 60, CY + 538, 120, 4);
      drawImageContain(ctx, logo, ccx - 50, CY + 555, 100, 90);
    }
  } else if (logo) {
    drawImageContain(ctx, logo, ccx - 62, CY + 395, 124, 124);
  }

  // ---- sağ: fotoğraf
  await drawPhoto(ctx, input, st, CX + 290, CY + 100, CW - 290 - 70, 560);

  // ---- isim
  const nameY = CY + 735;
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 8;
  text(ctx, upper(input.name), W / 2, nameY, { max: CW - 140, weight: 900, px: 104, min: 50, color: st.ink, align: "center" });
  ctx.restore();
  ctx.fillStyle = st.edge;
  ctx.fillRect(CX + 90, nameY + 70, CW - 180, 4);

  // ---- özellikler: iki sütun × üç satır, aralarında dikey çizgi
  const rowsTop = nameY + 120;
  const rowH = 96;
  const half = ATTR_KEYS.length / 2;
  for (const [i, key] of ATTR_KEYS.entries()) {
    const col = i < half ? 0 : 1;
    const row = i % half;
    const x = col === 0 ? CX + 120 : W / 2 + 70;
    const cy = rowsTop + row * rowH + rowH / 2;
    text(ctx, String(input.attrs[key]), x + 70, cy, { max: 140, weight: 900, px: 80, color: st.ink, align: "right" });
    text(ctx, ATTR_LABELS[key], x + 95, cy + 4, { max: 150, weight: 700, px: 58, color: st.soft });
  }
  ctx.fillStyle = st.edge;
  ctx.globalAlpha = 0.6;
  ctx.fillRect(W / 2 - 2, rowsTop + 12, 4, rowH * half - 24);
  ctx.globalAlpha = 1;

  // ---- alt: derece + sezon özeti
  const footY = rowsTop + rowH * half + 40;
  const s = input.summary;
  text(ctx, upper(`${tierLabel(input.tier)} kart${input.seasonNumber !== null ? ` · ${input.seasonNumber}. Sezon` : ""}`), W / 2, footY, { max: CW - 260, weight: 700, px: 40, color: st.ink, align: "center" });
  text(ctx, `${s.matches} MAÇ · ${s.goals} GOL · ${s.assists} ASİST · ${s.cleanSheets} CS`, W / 2, footY + 52, { max: CW - 300, weight: 600, px: 32, color: st.soft, align: "center" });

  // ---- kartın altında (zeminde): takım · lig
  const under = [input.team?.name ?? "Takımsız", input.leagueName].filter(Boolean).join(" · ");
  text(ctx, upper(`TYL · ${under}`), W / 2, H - 45, { max: W - 120, weight: 700, px: 34, color: C.muted, align: "center" });

  return canvas.toBuffer("image/png");
}
