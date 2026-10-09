import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { UploadError } from "../src/storage/uploads.ts";
import { shrinkLogo } from "../src/takim/logo.ts";
import { LOGO_MAX_BYTES } from "../src/takim/validation.ts";

/** Sıkıştırılamayan (rastgele pikselli) büyük resim: PNG'de 256 KB'ı rahat aşar. */
function noisyImage(side: number, format: "png" | "jpeg"): Buffer {
  const canvas = createCanvas(side, side);
  const ctx = canvas.getContext("2d");
  const data = ctx.createImageData(side, side);
  for (let i = 0; i < data.data.length; i++) data.data[i] = Math.floor(Math.random() * 256);
  ctx.putImageData(data, 0, 0);
  return format === "png" ? canvas.toBuffer("image/png") : canvas.toBuffer("image/jpeg", 100);
}

describe("shrinkLogo", () => {
  const dir = mkdtempSync(join(tmpdir(), "logo-"));

  it("256 KB üstü PNG küçülür, PNG kalır ve açılabilir", async () => {
    const path = join(dir, "big.png");
    writeFileSync(path, noisyImage(1200, "png"));
    assert.ok(statSync(path).size > LOGO_MAX_BYTES);
    const bytes = await shrinkLogo(path);
    assert.ok(bytes <= LOGO_MAX_BYTES);
    assert.equal(statSync(path).size, bytes);
    const out = readFileSync(path);
    assert.equal(out.subarray(1, 4).toString("ascii"), "PNG");
    const img = await loadImage(out);
    assert.ok(Math.max(img.width, img.height) <= 512);
  });

  it("256 KB üstü JPG küçülür ve JPG kalır", async () => {
    const path = join(dir, "big.jpg");
    writeFileSync(path, noisyImage(1600, "jpeg"));
    assert.ok(statSync(path).size > LOGO_MAX_BYTES);
    assert.ok((await shrinkLogo(path)) <= LOGO_MAX_BYTES);
    const out = readFileSync(path);
    assert.equal(out[0], 0xff);
    assert.equal(out[1], 0xd8);
  });

  it("sınırın altındaki dosyaya dokunmaz", async () => {
    const path = join(dir, "small.png");
    const original = noisyImage(64, "png");
    writeFileSync(path, original);
    assert.equal(await shrinkLogo(path), original.byteLength);
    assert.deepEqual(readFileSync(path), original);
  });

  it("resim olmayan büyük dosyada UploadError", async () => {
    const path = join(dir, "junk.png");
    writeFileSync(path, Buffer.alloc(LOGO_MAX_BYTES + 10, 7));
    await assert.rejects(shrinkLogo(path), UploadError);
  });
});
