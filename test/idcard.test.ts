import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildIdCardEmbed } from "../src/kayit/idCard.ts";

describe("ID kartı", () => {
  it("isim, ID, Discord etiketi ve profil resmi içerir", () => {
    const embed = buildIdCardEmbed({
      id: 3,
      guildId: "g",
      discordUserId: "u1",
      gameName: "onbirnumarayim",
      gameId: "#c48f57",
      position: "fw",
      captainBanUntilSeason: null,
      identityChangeSeason: null,
      avatarPath: "uploads/players/u1.png",
      status: "approved",
      staffMessageId: null,
      decidedBy: "s",
      decidedAt: null,
      rejectReason: null,
      idLogMessageId: null,
      createdAt: "2026-09-18T00:00:00Z",
    }).toJSON();
    assert.equal(embed.title, "🪪 onbirnumarayim");
    assert.deepEqual(
      embed.fields?.map((f) => [f.name, f.value]),
      [["Oyun ID", "`#c48f57`"], ["Mevki", "FW · Forvet"], ["Discord", "<@u1>"]],
    );
    assert.equal(embed.image?.url, "attachment://avatar-3.png");
  });
});

