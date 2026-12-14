import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LOGO_MAX_BYTES,
  LOGO_UPLOAD_MAX_BYTES,
  teamNameKey,
  validateLogo,
  validateRosterSelection,
  validateTeamName,
} from "../src/takim/validation.ts";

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

describe("validateLogo (rol ikonu kuralı)", () => {
  it("PNG/JPG kabul eder; 256 KB üstü de reddedilmez (bot küçültür)", () => {
    assert.equal(validateLogo("image/png", 1000).ok, true);
    assert.equal(validateLogo("image/jpeg; charset=binary", LOGO_MAX_BYTES).ok, true);
    assert.equal(validateLogo("image/png", LOGO_MAX_BYTES + 1).ok, true);
    assert.equal(validateLogo("image/png", LOGO_UPLOAD_MAX_BYTES).ok, true);
  });
  it("WEBP/GIF, boş ve büyük dosyayı reddeder", () => {
    assert.equal(validateLogo("image/webp", 1000).ok, false);
    assert.equal(validateLogo("image/gif", 1000).ok, false);
    assert.equal(validateLogo(null, 1000).ok, false);
    assert.equal(validateLogo("image/png", 0).ok, false);
    const big = validateLogo("image/png", LOGO_UPLOAD_MAX_BYTES + 1);
    assert.equal(big.ok, false);
    if (!big.ok) assert.match(big.error, /10 MB/);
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

