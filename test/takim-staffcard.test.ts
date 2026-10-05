import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTeamStaffEmbed } from "../src/takim/staffMessage.ts";

describe("takım başvurusu yetkili kartı", () => {
  const roster = [{ playerId: 1, role: "c1" as const, discordUserId: "u1", gameName: "A", gameId: "#a" }];
  const app = {
    id: 3, seasonId: 1, guildId: "g", name: "Kartal FC", logoPath: "teams/x.png", submittedBy: "u1", status: "approved" as const,
    roleId: "r1", emojiId: null, staffMessageId: "m1", decidedBy: "s1", decidedAt: "2026-09-20T18:00:00.000Z", rejectReason: null, createdAt: "2026-09-19T10:00:00.000Z",
  };
  const durum = (a: typeof app | (Omit<typeof app, "decidedAt"> & { decidedAt: null })) =>
    buildTeamStaffEmbed(a, roster, { status: "approved", decidedBy: "s1", roleId: "r1" }).toJSON().fields!.find((f) => f.name === "Durum")!.value;

  it("sonradan yenilenen onaylı kart onay anını kayıttan yazar (yenileme anını değil)", () => {
    assert.match(durum(app), new RegExp(`<t:${Date.parse(app.decidedAt) / 1000}:f>`));
    assert.match(durum(app), /<@&r1>/);
  });

  it("karar anında (kayıtta henüz yokken) şimdiki zaman yazılır", () => {
    const before = Math.floor(Date.now() / 1000);
    const at = Number(/<t:(\d+):f>/.exec(durum({ ...app, decidedAt: null }))![1]);
    assert.ok(at >= before && at <= Math.floor(Date.now() / 1000) + 1);
  });
});
