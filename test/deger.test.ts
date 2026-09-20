import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BASE_VALUE, VALUE_RULE, computeValue, formatValue, valueBreakdown } from "../src/deger/value.ts";

describe("piyasa değeri (saf)", () => {
  const empty = { matches: 0, won: 0, drawn: 0, goals: 0, assists: 0, cleanSheets: 0, potw: 0, totw: 0 };
  it("taban değer; sezon katkıları toplanır, 0,05'e yuvarlanır", () => {
    assert.equal(computeValue({ position: "fw", ...empty }), BASE_VALUE);
    // FW: 14 maç, 10 G 2 B, 20 gol 5 asist, 3 maçın adamı, 4 haftanın takımı
    const fw = computeValue({ position: "fw", matches: 14, won: 10, drawn: 2, goals: 20, assists: 5, cleanSheets: 0, potw: 3, totw: 4 });
    assert.equal(fw, 1 + 1.4 + 1.5 + 0.1 + 10 + 1.5 + 1.5 + 1.0);
    // GK: CS ağırlığı yüksek
    const gk = computeValue({ position: "gk", matches: 14, won: 10, drawn: 2, goals: 0, assists: 0, cleanSheets: 8, potw: 0, totw: 2 });
    assert.equal(gk, 1 + 1.4 + 1.5 + 0.1 + 4.8 + 0.5);
    // Mevkisiz: genel ağırlıklar; sezon sonu ödülleri
    assert.equal(computeValue({ position: null, ...empty, goals: 1, champion: 1, leader: 2 }), 1 + 0.4 + 1 + 2);
    assert.equal(computeValue({ position: "os", ...empty, goals: 1, assists: 1 }), 1.8);
    assert.equal(computeValue({ position: "def", ...empty, matches: 3 }), 1.3);
  });
  it("kalem kalem hesap ve biçim", () => {
    const lines = valueBreakdown({ position: "fw", ...empty, matches: 2, goals: 1 });
    assert.deepEqual(lines.map((l) => [l.label, l.amount]), [["Taban", 1], ["Maç (2 × 0.10)", 0.2], ["Gol (1 × 0.50)", 0.5]]);
    assert.equal(formatValue(12.5), "12,50 M €");
    assert.equal(formatValue(0.8), "0,80 M €");
    assert.match(VALUE_RULE, /Taban 1,00 M €/);
  });
});
