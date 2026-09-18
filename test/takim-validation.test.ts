import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { teamNameKey, validateRosterSelection, validateTeamName } from "../src/takim/validation.ts";

describe("validateTeamName", () => {
  it("boşlukları sadeleştirir", () => {
    assert.deepEqual(validateTeamName("  Kartal   FC "), { ok: true, value: "Kartal FC" });
  });
  it("sınırları uygular", () => {
    assert.equal(validateTeamName("K").ok, false);
    assert.equal(validateTeamName("a".repeat(33)).ok, false);
    assert.equal(validateTeamName("@everyone").ok, false);
  });
});

describe("teamNameKey", () => {
  it("Türkçe büyük/küçük harf ve boşluk farkını yok sayar", () => {
    assert.equal(teamNameKey("KARTAL  FC"), "kartal fc");
    assert.equal(teamNameKey("İSTANBUL"), "istanbul");
    assert.equal(teamNameKey("ISPARTA"), "ısparta");
    assert.equal(teamNameKey("kartal fc"), teamNameKey("Kartal FC"));
  });
});

describe("validateRosterSelection", () => {
  const base = { submitterId: "c1", c1: "c1", c2: "c2", players: ["p1", "p2"] };

  it("geçerli kadroyu kabul eder (4 kişi)", () => {
    const r = validateRosterSelection(base);
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.value.all, ["c1", "c2", "p1", "p2"]);
  });
  it("7 kişiyi kabul eder, 8'i reddeder", () => {
    assert.equal(validateRosterSelection({ ...base, players: ["p1", "p2", "p3", "p4", "p5"] }).ok, true);
    assert.equal(validateRosterSelection({ ...base, players: ["p1", "p2", "p3", "p4", "p5", "p6"] }).ok, false);
  });
  it("3 kişiyi reddeder", () => {
    assert.equal(validateRosterSelection({ ...base, players: ["p1"] }).ok, false);
  });
  it("C1 = C2 olamaz", () => {
    const r = validateRosterSelection({ ...base, c2: "c1" });
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.errors.some((e) => e.includes("aynı kişi")));
  });
  it("kaptan oyuncu listesinde tekrar edemez", () => {
    const r = validateRosterSelection({ ...base, players: ["c2", "p1"] });
    assert.equal(r.ok, false);
  });
  it("gönderen C1 veya C2 olmalı", () => {
    assert.equal(validateRosterSelection({ ...base, submitterId: "p1" }).ok, false);
    assert.equal(validateRosterSelection({ ...base, submitterId: "c2" }).ok, true);
  });
  it("gönderen verilmezse (yetkili düzenlemesi) kaptan kuralı atlanır", () => {
    const { submitterId: _ignored, ...withoutSubmitter } = base;
    assert.equal(validateRosterSelection(withoutSubmitter).ok, true);
    assert.equal(validateRosterSelection({ ...withoutSubmitter, c1: "c2" }).ok, false, "diğer kurallar yine geçerli");
  });
  it("eksik kaptanı bildirir", () => {
    const r = validateRosterSelection({ ...base, c2: undefined });
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.errors.some((e) => e.includes("C2")));
  });
  it("tekrar eden oyuncuları tekilleştirir", () => {
    const r = validateRosterSelection({ ...base, players: ["p1", "p1", "p2"] });
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.value.players, ["p1", "p2"]);
  });
});
