import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
import type { League } from "../src/db/leagues.ts";
import { LIG_FIELDS, LIG_IDS, buildLeagueCard, buildLeagueCardButtons, buildLeagueManager, buildLeagueModal } from "../src/lig/panel.ts";

const league: League = {
  id: 4,
  guildId: "g",
  seasonId: 1,
  name: "Süper Lig",
  teamCount: 2,
  fixtureChannelId: "cf",
  standingsChannelId: "cs",
  status: "waiting",
  createdBy: "o",
  startedAt: null,
  nextPostAt: null,
  lastPostedRound: 0,
  createdAt: "2026-09-18T00:00:00Z",
};

interface LabelJson {
  component: { type: number; custom_id: string; value?: string; options?: Array<{ value: string; description?: string; default?: boolean }>; default_values?: Array<{ id: string }> };
}

describe("lig formu", () => {
  it("5 alan: ad, sayı, takımlar (kadro açıklamalı), fikstür kanalı, puan durumu kanalı; varsayılanlar dolu gelir", () => {
    const teams = [
      { id: 1, name: "Kartal", rosterNames: ["C1 Ali", "C2 Veli", "Can"] },
      { id: 2, name: "Aslan", rosterNames: Array.from({ length: 30 }, (_, i) => `Oyuncu${i}`) },
    ];
    const comps = buildLeagueModal(LIG_IDS.editForm(4), "Düzenle", teams, {
      name: "Süper Lig",
      teamCount: 2,
      teamIds: [2],
      fixtureChannelId: "cf",
      standingsChannelId: "cs",
    }).toJSON().components as unknown as LabelJson[];
    assert.deepEqual(
      comps.map((c) => [c.component.type, c.component.custom_id]),
      [
        [ComponentType.TextInput, LIG_FIELDS.name],
        [ComponentType.TextInput, LIG_FIELDS.count],
        [ComponentType.StringSelect, LIG_FIELDS.teams],
        [ComponentType.ChannelSelect, LIG_FIELDS.fixture],
        [ComponentType.ChannelSelect, LIG_FIELDS.standings],
      ],
    );
    assert.equal(comps[0]!.component.value, "Süper Lig");
    assert.equal(comps[1]!.component.value, "2");
    const options = comps[2]!.component.options!;
    assert.equal(options[0]!.description, "C1 Ali, C2 Veli, Can");
    assert.ok(options[1]!.description!.length <= 100 && options[1]!.description!.endsWith("…"), "uzun kadro kısaltılır");
    assert.deepEqual(options.map((o) => o.default ?? false), [false, true]);
    assert.deepEqual(comps[3]!.component.default_values?.map((d) => d.id), ["cf"]);
  });
});

describe("lig yönetimi mesajı ve kartı", () => {
  it("lig yokken yalnızca oluştur butonu; lig varken seçici de gelir", () => {
    const none = buildLeagueManager(15, []);
    assert.equal(none.components.length, 1);
    const some = buildLeagueManager(15, [{ league, teamCount: 2 }]);
    assert.equal(some.components.length, 2);
    assert.match(some.embeds[0]!.toJSON().description ?? "", /Süper Lig/);
  });

  it("kart takımları ve kadroları listeler; bekleyen ligde Düzenle + Başlat butonu", () => {
    const embed = buildLeagueCard(league, [
      { id: 1, name: "Kartal", roleId: "r1", roster: [{ playerId: 1, role: "c1", discordUserId: "u1", gameName: "Ali", gameId: "#a1" }] },
    ]).toJSON();
    assert.equal(embed.title, "🏆 Süper Lig");
    assert.equal(embed.fields?.[0]?.name, "Kartal");
    assert.match(embed.fields?.[0]?.value ?? "", /<@&r1>[\s\S]*C1 Ali#a1/);
    assert.match(embed.description ?? "", /3 hükmen, 3 erteleme/);
    const buttons = buildLeagueCardButtons(league)[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id);
    assert.deepEqual(buttons, [LIG_IDS.edit(4), LIG_IDS.start(4)]);
    assert.deepEqual(buildLeagueCardButtons({ ...league, status: "active" }), []);
  });
});
