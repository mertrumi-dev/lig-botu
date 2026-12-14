import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateLeagueName,
  validateTeamCount,
  validateTeamSelection,
} from "../src/lig/validation.ts";

describe("lig doğrulama", () => {
  it("lig adı: boşluk sadeleştirme ve sınırlar", () => {
    assert.deepEqual(validateLeagueName("  TYL   Süper Lig "), { ok: true, value: "TYL Süper Lig" });
    assert.equal(validateLeagueName("A").ok, false);
    assert.equal(validateLeagueName("@everyone").ok, false);
  });
  it("takım sayısı: 2-25 arası tam sayı", () => {
    assert.deepEqual(validateTeamCount(" 8 "), { ok: true, value: 8 });
    assert.equal(validateTeamCount("1").ok, false);
    assert.equal(validateTeamCount("26").ok, false);
    assert.equal(validateTeamCount("8a").ok, false);
    assert.equal(validateTeamCount("").ok, false);
  });
  it("seçim: tekilleştirir ve sayı ile eşleşmeli", () => {
    assert.deepEqual(validateTeamSelection(3, ["5", "7", "7", "9"]), { ok: true, value: [5, 7, 9] });
    const r = validateTeamSelection(4, ["5", "7"]);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /4 girildi ama 2/);
  });
});

