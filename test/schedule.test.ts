import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addWeek, nextWeeklyPostAt } from "../src/lig/schedule.ts";

// Pazartesi 02:00 TR = Pazar 23:00 UTC
describe("haftalık paylaşım zamanı (Pazartesi 02:00 TR)", () => {
  it("hafta ortasından sonraki Pazartesi", () => {
    assert.equal(nextWeeklyPostAt(new Date("2026-09-16T12:00:00Z")).toISOString(), "2026-09-20T23:00:00.000Z"); // Çarşamba → Pzt 21 Eyl
  });
  it("Pazartesi 01:00 TR ise aynı gün 02:00", () => {
    assert.equal(nextWeeklyPostAt(new Date("2026-09-20T22:00:00Z")).toISOString(), "2026-09-20T23:00:00.000Z");
  });
  it("tam 02:00 TR'de veya sonrasında bir sonraki hafta", () => {
    assert.equal(nextWeeklyPostAt(new Date("2026-09-20T23:00:00Z")).toISOString(), "2026-09-27T23:00:00.000Z");
    assert.equal(nextWeeklyPostAt(new Date("2026-09-21T10:00:00Z")).toISOString(), "2026-09-27T23:00:00.000Z");
  });
  it("ay/yıl sınırını geçer", () => {
    assert.equal(nextWeeklyPostAt(new Date("2026-12-30T12:00:00Z")).toISOString(), "2027-01-03T23:00:00.000Z");
    assert.equal(addWeek(new Date("2026-12-27T23:00:00Z")).toISOString(), "2027-01-03T23:00:00.000Z");
  });
});
