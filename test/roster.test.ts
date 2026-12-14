import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rosterDiff } from "../src/takim/roster.ts";

const m = (playerId: number, role: "c1" | "c2" | "player") => ({ playerId, role, discordUserId: `u${playerId}` });

describe("rosterDiff", () => {
  it("aynı kadro → değişiklik yok (sıra fark etmez)", () => {
    const d = rosterDiff([m(1, "c1"), m(2, "c2"), m(3, "player")], [m(3, "player"), m(1, "c1"), m(2, "c2")]);
    assert.equal(d.changed, false);
    assert.deepEqual([d.added, d.removed, d.roleChanged], [[], [], []]);
  });

  it("giren, çıkan ve rolü değişeni ayırır", () => {
    const before = [m(1, "c1"), m(2, "c2"), m(3, "player"), m(4, "player")];
    const after = [m(2, "c1"), m(1, "c2"), m(3, "player"), m(5, "player")];
    const d = rosterDiff(before, after);
    assert.equal(d.changed, true);
    assert.deepEqual(d.added.map((x) => x.playerId), [5]);
    assert.deepEqual(d.removed.map((x) => x.playerId), [4]);
    assert.deepEqual(
      d.roleChanged.map((c) => [c.member.playerId, c.from, c.member.role]),
      [[2, "c2", "c1"], [1, "c1", "c2"]],
    );
  });
});

