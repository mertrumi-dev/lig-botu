import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextPeriod, nextPostAt } from "../src/lig/schedule.ts";

// 02:00 TR = önceki gün 23:00 UTC
describe("paylaşım zamanı (her gün 02:00 TR; 1 hafta = 1 gün)", () => {
  it("gün içinden sonraki 02:00", () => {
    assert.equal(nextPostAt(new Date("2026-09-16T12:00:00Z")).toISOString(), "2026-09-16T23:00:00.000Z"); // 16 Eyl 15:00 TR → 17 Eyl 02:00 TR
  });
  it("01:00 TR ise aynı gün 02:00", () => {
    assert.equal(nextPostAt(new Date("2026-09-16T22:00:00Z")).toISOString(), "2026-09-16T23:00:00.000Z");
  });
  it("tam 02:00 TR'de veya hemen sonrasında ertesi gün", () => {
    assert.equal(nextPostAt(new Date("2026-09-16T23:00:00Z")).toISOString(), "2026-09-17T23:00:00.000Z");
    assert.equal(nextPostAt(new Date("2026-09-17T00:30:00Z")).toISOString(), "2026-09-17T23:00:00.000Z"); // 03:30 TR
  });
  it("ay/yıl sınırını geçer; sıradaki dönem bir gün sonra", () => {
    assert.equal(nextPostAt(new Date("2026-12-31T20:00:00Z")).toISOString(), "2026-12-31T23:00:00.000Z"); // 31 Ara 23:00 TR → 1 Oca 02:00 TR
    assert.equal(nextPeriod(new Date("2026-12-31T23:00:00Z")).toISOString(), "2027-01-01T23:00:00.000Z");
  });
});
