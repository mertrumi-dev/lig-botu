import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DESCRIPTION_MAX, EMBEDS_TOTAL_MAX, buildRulesPages, embedsLength } from "../src/kurallar/card.ts";

/** Kart metninin tamamı: başlıklar, açıklamalar ve alanlar. */
function allText(): string {
  return buildRulesPages()
    .flat()
    .map((e) => {
      const d = e.toJSON();
      return [d.title ?? "", d.description ?? "", ...(d.fields ?? []).flatMap((f) => [f.name, f.value])].join("\n");
    })
    .join("\n");
}

describe("kural kartı", () => {
  it("her mesaj Discord sınırlarına sığar: en fazla 10 embed, 6000 karakter, alanlar 1024, açıklama 4096", () => {
    const pages = buildRulesPages();
    assert.ok(pages.length >= 1);
    for (const embeds of pages) {
      assert.ok(embeds.length <= 10, "bir mesajda en fazla 10 embed");
      assert.ok(embedsLength(embeds) <= EMBEDS_TOTAL_MAX, `sayfa toplamı ${embedsLength(embeds)}`);
      for (const e of embeds) {
        const d = e.toJSON();
        assert.ok((d.description?.length ?? 0) <= DESCRIPTION_MAX);
        assert.ok((d.fields ?? []).length <= 25);
        for (const f of d.fields ?? []) {
          assert.ok(f.name.length <= 256, `alan başlığı: ${f.name}`);
          assert.ok(f.value.length <= 1024, `alan metni: ${f.name}`);
        }
      }
    }
  });
  it("botun sabitlerini ve kural kitabı maddelerini içerir", () => {
    const text = allText();
    assert.match(text, /\*\*10 dk\*\* sonra rakip gelmediyse/, "rakip gelmedi bekleme süresi");
    assert.match(text, /her durumda talebi açan takımdan düşer/, "erteleme hakkı kuralı");
    // ELO / Ranked bu sezon kapalı: yerine Hazırlık Maçı bölümü
    assert.match(text, /TYL HZ #12/);
    assert.match(text, /2 haneli şifre yalnızca DM'den/);
    assert.doesNotMatch(text, /Kaleci\*\* ya da \*\*Hücum/, "ELO kuyruğu anlatılmaz");
    assert.match(text, /7\+7 dk/);
    assert.match(text, /en fazla \*\*5 gol\*\*/);
    assert.match(text, /KK/);
    assert.match(text, /Takım kapatmak/, "disiplin skalası");
  });
});
