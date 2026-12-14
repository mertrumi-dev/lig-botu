import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { roleChangesForApproval, roleChangesForDiff } from "../src/takim/roles.ts";

const m = (playerId: number, role: "c1" | "c2" | "player") => ({ playerId, role, discordUserId: `u${playerId}` });
const brief = (c: { userId: string; roleId: string; op: string }) => `${c.op} ${c.roleId} ${c.userId}`;

describe("rol değişiklikleri", () => {
  it("onay: herkese takım rolü, kaptanlara ek olarak kaptan rolü", () => {
    const changes = roleChangesForApproval([m(1, "c1"), m(2, "c2"), m(3, "player")], "team", "cap");
    assert.deepEqual(changes.map(brief), ["add team u1", "add cap u1", "add team u2", "add cap u2", "add team u3"]);
  });

  it("takım rolü yoksa (oluşturulamadı) yalnızca kaptan rolü; kaptan rolü ayarlı değilse yalnızca takım rolü", () => {
    assert.deepEqual(roleChangesForApproval([m(1, "c1"), m(3, "player")], null, "cap").map(brief), ["add cap u1"]);
    assert.deepEqual(roleChangesForApproval([m(1, "c1"), m(3, "player")], "team", null).map(brief), ["add team u1", "add team u3"]);
  });

  it("kadro farkı: çıkandan alınır, girene verilir, kaptanlık değişimi yalnızca kaptan rolünü etkiler", () => {
    const diff = {
      added: [m(5, "player"), m(6, "c2")],
      removed: [m(4, "player"), m(2, "c2")],
      roleChanged: [
        { member: m(1, "player"), from: "c1" as const },
        { member: m(3, "c1"), from: "player" as const },
      ],
    };
    assert.deepEqual(roleChangesForDiff(diff, "team", "cap").map(brief), [
      "remove team u4",
      "remove team u2",
      "remove cap u2",
      "add team u5",
      "add team u6",
      "add cap u6",
      "remove cap u1",
      "add cap u3",
    ]);
  });

  it("C1 ↔ C2 değişimi kaptan rolünü değiştirmez", () => {
    const diff = { added: [], removed: [], roleChanged: [{ member: m(1, "c2"), from: "c1" as const }, { member: m(2, "c1"), from: "c2" as const }] };
    assert.deepEqual(roleChangesForDiff(diff, "team", "cap"), []);
  });
});

