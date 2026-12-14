import { createCanvas } from "@napi-rs/canvas";
import { bullets, bulletsH, sectionTitle } from "./duyuru.ts";
import { background, ensureFonts, footer, header } from "./tyl.ts";

const W = 1200;

export interface ChannelBannerInput {

  readonly title: string;

  readonly chip?: string;

  readonly lines: readonly string[];
  readonly seasonNumber: number | null;
}

export async function renderChannelBanner(input: ChannelBannerInput): Promise<Buffer> {
  ensureFonts();
  const H = 330 + 20 + 64 + bulletsH(input.lines.length) + 170;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  await background(ctx, W, H, { watermark: { cx: W / 2, cy: H / 2 + 60, h: 420 } });
  let y = await header(ctx, W, { kicker: "TYL", title: input.title, ...(input.chip ? { chip: input.chip } : {}) });
  y = sectionTitle(ctx, y + 20, "Nasıl çalışır");
  bullets(ctx, y, input.lines);
  footer(ctx, W, H, "Türkiye Yüceler Ligi", input.seasonNumber);
  return canvas.toBuffer("image/png");
}

