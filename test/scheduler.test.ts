import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { leaderLines } from "../src/lig/archive.ts";
import { planWeeklyPost, unreportedNote } from "../src/lig/scheduler.ts";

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

describe("02:00 kapanış notu", () => {
  it("hiç saat teklifi yapılmadıysa 'Saat önerisi yapılmadı', aksi halde 'Sonuç bildirilmedi'", () => {
    assert.equal(unreportedNote({ status: "expired" }, 0), "Saat önerisi yapılmadı");
    assert.equal(unreportedNote({ status: "expired" }, 2), "Sonuç bildirilmedi", "hükmen geri alınıp süresi geçmiş maç: teklif vardı");
    assert.equal(unreportedNote({ status: "agreed" }, 1), "Sonuç bildirilmedi", "saat anlaşıldı ama sonuç bildirilmedi");
    assert.equal(unreportedNote(null, 0), "Sonuç bildirilmedi", "saat ayarlaması hiç açılmamış maç");
  });
});

describe("onur listesi kral satırları", () => {
  it("eşit değerdekiler '&' ile aynı satırda, sıra değere göre", () => {
    const rows = [
      { name: "Paz", team: "Hannover", value: 12 },
      { name: "Correa", team: "Livingston", value: 12 },
      { name: "Pogba", team: "Inter", value: 9 },
    ];
    assert.equal(leaderLines(rows), "1. Paz (Hannover) & Correa (Livingston) — 12\n2. Pogba (Inter) — 9");
    assert.equal(leaderLines([]), "—");
  });
});

