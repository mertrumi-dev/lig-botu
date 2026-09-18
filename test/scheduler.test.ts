import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planWeeklyPost } from "../src/lig/scheduler.ts";

describe("haftalık paylaşım planı", () => {
  it("sıradaki haftayı ve oynanan hafta sayısını verir", () => {
    assert.deepEqual(planWeeklyPost(0, 6), { round: 1, playedRounds: 0 });
    assert.deepEqual(planWeeklyPost(3, 6), { round: 4, playedRounds: 3 });
    assert.deepEqual(planWeeklyPost(5, 6), { round: 6, playedRounds: 5 });
  });
  it("tüm haftalar atılınca son puan durumu ile biter", () => {
    assert.deepEqual(planWeeklyPost(6, 6), { round: null, playedRounds: 6 });
    assert.deepEqual(planWeeklyPost(0, 0), { round: null, playedRounds: 0 }, "fikstürü olmayan lig");
  });
});
