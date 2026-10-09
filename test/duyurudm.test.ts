import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { slashCommands } from "../src/discord/commands/index.ts";
import { componentHandlers } from "../src/discord/components/index.ts";
import { DM_DELAY_MS, DM_MAX_FAIL_STREAK, DUYURU_DM_ACTIVE, estimateMinutes, outcomeOfError, progressText, parseMessageLink, sendSequential } from "../src/duyuru/dm.ts";

const G = "1343134947418046486";

describe("duyuru DM", () => {
  it("mesaj linki: yalnızca bu sunucunun linki", () => {
    assert.deepEqual(parseMessageLink(`https://discord.com/channels/${G}/1400000000000000001/1400000000000000002`, G), { channelId: "1400000000000000001", messageId: "1400000000000000002" });
    assert.ok(parseMessageLink(`https://ptb.discord.com/channels/${G}/1400000000000000001/1400000000000000002/`, G));
    assert.equal(parseMessageLink(`https://discord.com/channels/1111111111111111111/1400000000000000001/1400000000000000002`, G), null);
    assert.equal(parseMessageLink("selam", G), null);
  });

  it("sırayla gönderir, tekrar edeni bir kez sayar, gitmeyeni (hata dahil) geçer, aralarda bekler", async () => {
    const waits: number[] = [];
    const sent: string[] = [];
    const r = await sendSequential(
      ["a", "b", "a", "c", "d"],
      async (id) => {
        if (id === "c") throw new Error("DM kapalı");
        sent.push(id);
        return id !== "d" ? "sent" : "failed";
      },
      { sleep: async (ms) => void waits.push(ms) },
    );
    assert.deepEqual(r, { sent: 2, failed: 2, stopped: null, remaining: 0 });
    assert.deepEqual(sent, ["a", "b", "d"]);
    assert.deepEqual(waits, [DM_DELAY_MS, DM_DELAY_MS, DM_DELAY_MS]);
  });

  it("fren: Discord 'çok hızlı DM' (40003) ya da spam (20026) derse hemen durur", async () => {
    assert.equal(outcomeOfError({ code: 40003 }), "halt");
    assert.equal(outcomeOfError({ code: 20026 }), "halt");
    assert.equal(outcomeOfError({ code: 50007 }), "failed", "DM kapalı: geç, durma");
    assert.equal(outcomeOfError(new Error("ağ")), "failed");
    const tried: string[] = [];
    const r = await sendSequential(
      ["a", "b", "c", "d"],
      async (id) => {
        tried.push(id);
        if (id === "b") throw Object.assign(new Error("Opening DMs too fast"), { code: 40003 });
        return "sent";
      },
      { sleep: async () => {} },
    );
    assert.deepEqual(r, { sent: 1, failed: 0, stopped: "discord", remaining: 3 });
    assert.deepEqual(tried, ["a", "b"]);
  });

  it("fren: arka arkaya N kişiye gitmezse durur; araya giden girerse sayaç sıfırlanır", async () => {
    assert.equal(DM_MAX_FAIL_STREAK, 20);
    const ids = Array.from({ length: 10 }, (_, i) => `u${i}`);
    const r = await sendSequential(ids, async () => "failed", { sleep: async () => {}, maxFailStreak: 3 });
    assert.deepEqual(r, { sent: 0, failed: 3, stopped: "streak", remaining: 7 });
    const mixed = await sendSequential(ids, async (id) => (id === "u2" || id === "u5" ? "sent" : "failed"), { sleep: async () => {}, maxFailStreak: 3 });
    assert.deepEqual(mixed, { sent: 2, failed: 7, stopped: "streak", remaining: 1 });
    const last = await sendSequential(["a", "b", "c"], async () => "failed", { sleep: async () => {}, maxFailStreak: 3 });
    assert.equal(last.stopped, null, "son kişide sınıra ulaşmak 'durdu' sayılmaz");
  });

  it("ilerleme satırı kalan süreyi gerçek hızdan hesaplar", () => {
    // 36 kişi 12 dakikada → kişi başı 20 sn; kalan 475 kişi ≈ 159 dk
    assert.equal(progressText(36, 511, { sent: 33, failed: 3 }, 12 * 60_000), "36/511 · ✅ 33 · ❌ 3 · kalan ~159 dk");
    assert.equal(progressText(0, 511, { sent: 0, failed: 0 }, 0), "0/511 · ✅ 0 · ❌ 0");
    assert.equal(progressText(511, 511, { sent: 500, failed: 11 }, 1), "511/511 · ✅ 500 · ❌ 11");
  });

  it("süre tahmini ve kayıt", () => {
    assert.equal(estimateMinutes(300), 15);
    assert.equal(estimateMinutes(1), 1);
    // Toplu DM kapalı (2026-10-09): komut kaydedilmez, buton işleyicisi kalır ("kapalı" der).
    assert.equal(slashCommands.some((c) => c.data.name === "duyuru-dm"), DUYURU_DM_ACTIVE);
    assert.ok(componentHandlers.some((h) => h.prefix === "dmd"));
  });
});
