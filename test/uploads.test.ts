import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { UploadError, saveUploadFromUrl } from "../src/storage/uploads.ts";

test("indirme yarıda koparsa UploadError fırlatılır (genel hata değil)", async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "image/png", "content-length": "100000" });
    res.write(Buffer.alloc(1000));
    setTimeout(() => res.socket?.destroy(), 20);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  const dir = mkdtempSync(join(tmpdir(), "upl-"));
  try {
    await assert.rejects(saveUploadFromUrl(dir, "players", "a.png", `http://127.0.0.1:${port}/a.png`, 8 * 1024 * 1024), UploadError);
  } finally {
    server.close();
  }
});

