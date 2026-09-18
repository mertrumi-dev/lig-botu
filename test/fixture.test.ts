import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { byeTeams, generateDoubleRoundRobin, roundsPerHalf, totalRounds } from "../src/lig/fixture.ts";

function check(n: number) {
  const ids = Array.from({ length: n }, (_, i) => 100 + i);
  const fx = generateDoubleRoundRobin(ids);
  const rounds = totalRounds(n);
  assert.equal(fx.length, n * (n - 1), `${n} takım: toplam maç`);
  assert.equal(Math.max(...fx.map((m) => m.round)), rounds, "hafta sayısı");

  // Her çift tam iki kez: bir ev, bir deplasman; ikinci devrede yön ters.
  const seen = new Map<string, number>();
  for (const m of fx) seen.set(`${m.home}-${m.away}`, (seen.get(`${m.home}-${m.away}`) ?? 0) + 1);
  for (const a of ids) for (const b of ids) if (a !== b) assert.equal(seen.get(`${a}-${b}`), 1, `${a} ev sahibi ${b} deplasman bir kez`);

  // Bir takım bir haftada en fazla bir maç; devre etiketi haftaya göre.
  for (let r = 1; r <= rounds; r++) {
    const rm = fx.filter((m) => m.round === r);
    const teams = rm.flatMap((m) => [m.home, m.away]);
    assert.equal(new Set(teams).size, teams.length, `${r}. haftada takım tekrarı yok`);
    for (const m of rm) assert.equal(m.half, r <= roundsPerHalf(n) ? 1 : 2);
    const byes = byeTeams(ids, rm);
    assert.equal(byes.length, n % 2 === 0 ? 0 : 1, "tek sayıda takımda her hafta bir bay");
  }
  // Ev sahibi sayısı herkes için n-1.
  for (const id of ids) assert.equal(fx.filter((m) => m.home === id).length, n - 1);

  // Profesyonel dengeleme: aynı tarafta (ev/deplasman) üst üste en fazla 3 maç, o da yalnızca devre geçişinde.
  const perHalf = roundsPerHalf(n);
  for (const id of ids) {
    let streak = 0;
    let last = "";
    for (let r = 1; r <= rounds; r++) {
      const m = fx.find((x) => x.round === r && (x.home === id || x.away === id));
      if (!m) continue;
      const side = m.home === id ? "H" : "A";
      streak = side === last ? streak + 1 : 1;
      const atBoundary = r >= perHalf && r <= perHalf + 2;
      assert.ok(streak <= (atBoundary ? 3 : 2), `${n} takım: takım ${id} ${r}. haftada üst üste ${streak}. kez ${side}`);
      last = side;
    }
  }
}

describe("fikstür üretimi (çift devre)", () => {
  it("çift sayıda takım (4, 6, 10)", () => {
    for (const n of [4, 6, 10]) check(n);
  });
  it("tek sayıda takım (3, 5, 7) — bay ile", () => {
    for (const n of [3, 5, 7]) check(n);
  });
  it("2'den az takımda boş", () => {
    assert.deepEqual(generateDoubleRoundRobin([1]), []);
  });
  it("ev/deplasman ilk devrede dengeli (fark en fazla 1)", () => {
    for (const n of [4, 6, 8, 10, 12, 7]) {
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      const first = generateDoubleRoundRobin(ids).filter((m) => m.half === 1);
      const homes = ids.map((id) => first.filter((m) => m.home === id).length);
      assert.ok(Math.max(...homes) - Math.min(...homes) <= 1, `${n} takım: ev sayıları ${homes.join(",")}`);
    }
  });
});
