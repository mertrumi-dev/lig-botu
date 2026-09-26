import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMBEDS_TOTAL_MAX, buildRulesEmbeds, embedsLength } from "../src/kurallar/card.ts";

describe("kural kartı", () => {
  it("dört embed; toplam metin Discord sınırının (6000) altında, her açıklama 4096'yı aşmaz", () => {
    const embeds = buildRulesEmbeds();
    assert.equal(embeds.length, 4);
    for (const e of embeds) assert.ok((e.toJSON().description?.length ?? 0) <= 4096);
    assert.ok(embedsLength(embeds) <= EMBEDS_TOTAL_MAX, `toplam ${embedsLength(embeds)}`);
  });
  it("botun sabitlerini ve TYL kural kitabı maddelerini içerir", () => {
    const text = buildRulesEmbeds().map((e) => e.toJSON().description ?? "").join("\n");
    assert.match(text, /\*\*10 dk\*\* sonra/, "rakip gelmedi bekleme süresi");
    assert.match(text, /7\+7 dk/);
    assert.match(text, /en fazla \*\*5 gol\*\*/);
    assert.match(text, /KK/);
    assert.match(text, /Takım kapatmak: mevcut \+ sonraki sezon/);
  });
});
