import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEmoji } from "../src/discord/commands/ayar.ts";
import { DEFAULT_EMOJIS, formatResultMessage } from "../src/mac/format.ts";
import { emojiName } from "../src/mac/post.ts";

const E = { goal: "<:gol:1>", assist: "<:asist:2>", cs: "<:cs:3>" };
const stat = (teamId: number, name: string, goals: number, assists = 0, cs = 0) => ({ teamId, playerId: 0, goals, assists, cleanSheets: cs, gameName: name, gameId: "#x" });

describe("maç sonucu mesaj formatı", () => {
  it("kullanıcı formatı: başlık, takım satırları, ayraç, KK", () => {
    const text = formatResultMessage({
      home: { name: "Eternal Fire", emoji: "<:ef:10>", score: 3, stats: [stat(1, "Paz", 2), stat(1, "Pogba", 0, 1)] },
      away: { name: "Osmanlıspor", emoji: "<:os:11>", score: 1, stats: [stat(2, "Correa", 1)] },
      emojis: E,
    });
    assert.equal(
      text,
      [
        "Eternal Fire <:ef:10> 3 – 1 <:os:11> Osmanlıspor",
        "",
        "<:ef:10> | Paz <:gol:1><:gol:1>",
        "<:ef:10> | Pogba <:asist:2>",
        "<:ef:10> | KK <:gol:1>",
        "– – – – – –",
        "<:os:11> | Correa <:gol:1>",
      ].join("\n"),
    );
  });
  it("emoji yoksa ad yalnız; not varsa istatistik yerine not", () => {
    const text = formatResultMessage({
      home: { name: "Hannover", emoji: null, score: 3, stats: [] },
      away: { name: "Livingston", emoji: null, score: 0, stats: [] },
      emojis: DEFAULT_EMOJIS,
      note: "Hükmen",
    });
    assert.equal(text, "Hannover 3 – 0 Livingston\n\n( Hükmen )");
  });
  it("istatistik girilmemişse yalnızca başlık (KK satırı dahil edilmez… skor 0-0)", () => {
    const text = formatResultMessage({
      home: { name: "A", emoji: null, score: 0, stats: [] },
      away: { name: "B", emoji: null, score: 0, stats: [] },
      emojis: DEFAULT_EMOJIS,
    });
    assert.equal(text, "A 0 – 0 B");
  });
  it("sıfır satırı olan oyuncu yazılmaz; CS emojisi", () => {
    const text = formatResultMessage({
      home: { name: "A", emoji: null, score: 1, stats: [stat(1, "Bos", 0), stat(1, "Kaleci", 0, 0, 1), stat(1, "Golcu", 1)] },
      away: { name: "B", emoji: null, score: 0, stats: [] },
      emojis: E,
    });
    assert.match(text, /\| Kaleci <:cs:3>/);
    assert.doesNotMatch(text, /Bos/);
    assert.doesNotMatch(text, /KK/);
  });
});

describe("emoji ayarı ve takım emoji adı", () => {
  it("sunucu emojisi ve unicode kabul, düz metin red", () => {
    assert.equal(parseEmoji("<:gol:123456789012345678>"), "<:gol:123456789012345678>");
    assert.equal(parseEmoji(" <a:top:123456789012345678> "), "<a:top:123456789012345678>");
    assert.equal(parseEmoji("⚽"), "⚽");
    assert.equal(parseEmoji("gol"), null);
    assert.equal(parseEmoji(":gol:"), null);
    assert.equal(parseEmoji("iki kelime"), null);
  });
  it("takım emoji adı Discord kurallarına uyar", () => {
    assert.equal(emojiName("Boğaziçi Boğaları", 7), "bogazici_bogalari_7");
    assert.equal(emojiName("İç Anadolu Kartalları FC", 12), "ic_anadolu_kartallari_fc_12");
    assert.match(emojiName("X", 3), /^takim_3$/);
    assert.ok(emojiName("Çok Uzun Bir Takım Adı Buraya Kadar Gider", 99).length <= 32);
  });
});

