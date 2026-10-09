import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { slashCommands } from "../src/discord/commands/index.ts";
import { componentHandlers } from "../src/discord/components/index.ts";
import { DM_DELAY_MS, estimateMinutes, parseMessageLink, sendSequential } from "../src/duyuru/dm.ts";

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
        return id !== "d";
      },
      { sleep: async (ms) => void waits.push(ms) },
    );
    assert.deepEqual(r, { sent: 2, failed: 2 });
    assert.deepEqual(sent, ["a", "b", "d"]);
    assert.deepEqual(waits, [DM_DELAY_MS, DM_DELAY_MS, DM_DELAY_MS]);
  });

  it("süre tahmini ve kayıt", () => {
    assert.equal(estimateMinutes(300), 15);
    assert.equal(estimateMinutes(1), 1);
    assert.ok(slashCommands.some((c) => c.data.name === "duyuru-dm"));
    assert.ok(componentHandlers.some((h) => h.prefix === "dmd"));
  });
});
