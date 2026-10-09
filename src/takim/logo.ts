// Büyük takım logosunu Discord rol ikonu / emoji sınırına (256 KB) sığacak kadar küçültür.
// Neden: kaptanlar logoyu kendileri küçültmekle uğraşmasın (kullanıcı isteği 2026-10-09); bot küçültüp öyle kaydeder.

import { readFileSync, writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { UploadError } from "../storage/uploads.ts";
import { LOGO_MAX_BYTES } from "./validation.ts";

/** Denenen en uzun kenar boyları (piksel), büyükten küçüğe. Rol ikonu 64 px, görseller en fazla ~300 px çizer. */
const SIDES = [512, 384, 256, 192, 128] as const;

/**
 * Dosya sınırı aşıyorsa yerinde küçültür (PNG şeffaflığı korur, JPG JPG kalır) ve yeni boyutu döner.
 * Sınırın altındaysa dosyaya dokunmaz. Okunamayan resimde UploadError.
 */
export async function shrinkLogo(absolutePath: string, maxBytes = LOGO_MAX_BYTES): Promise<number> {
  const original = readFileSync(absolutePath);
  if (original.byteLength <= maxBytes) return original.byteLength;

  let image;
  try {
    image = await loadImage(original);
  } catch {
    throw new UploadError("Logo okunamadı. Başka bir PNG/JPG dosyasıyla tekrar dene.");
  }
  const jpeg = /\.jpe?g$/i.test(absolutePath);
  const longest = Math.max(image.width, image.height);
  for (const side of SIDES) {
    const scale = Math.min(1, side / longest);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = createCanvas(width, height);
    canvas.getContext("2d").drawImage(image, 0, 0, width, height);
    const out = jpeg ? await canvas.encode("jpeg", 85) : await canvas.encode("png");
    if (out.byteLength <= maxBytes) {
      writeFileSync(absolutePath, out);
      return out.byteLength;
    }
  }
  throw new UploadError("Logo küçültülemedi. Daha sade bir PNG/JPG ile tekrar dene.");
}
