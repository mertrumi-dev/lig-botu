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
  it("lig yokken yalnızca oluştur butonu; açık lig varken oluştur yok, yalnızca seçici; biten ligde ikisi de", () => {
    const none = buildLeagueManager(15, []);
    assert.equal(none.components.length, 1);
    const ids = (m: ReturnType<typeof buildLeagueManager>) => m.components.map((r) => (r.toJSON().components[0] as { custom_id: string }).custom_id);
    const open = buildLeagueManager(15, [{ league, teamCount: 2 }]);
    assert.deepEqual(ids(open), [LIG_IDS.select]);
    assert.match(open.embeds[0]!.toJSON().description ?? "", /Süper Lig/);
    assert.match(open.embeds[0]!.toJSON().description ?? "", /tek lig/);
    const done = buildLeagueManager(15, [{ league: { ...league, status: "finished" }, teamCount: 2 }]);
    assert.deepEqual(ids(done), [LIG_IDS.create, LIG_IDS.select]);
  });

  const kartal = {
    id: 1, name: "Kartal", roleId: "r1",
    roster: [{ playerId: 1, role: "c1" as const, discordUserId: "u1", gameName: "Ali", gameId: "#a1" }],
    slotStatus: "active" as const, replacesName: null, replacedByName: null,
  };

  it("kart takımları ve kadroları listeler; bekleyen ligde Düzenle + Başlat butonu", () => {
    const embed = buildLeagueCard(league, [kartal]).toJSON();
    assert.equal(embed.title, "🏆 Süper Lig");
    assert.equal(embed.fields?.[0]?.name, "Kartal");
    assert.match(embed.fields?.[0]?.value ?? "", /<@&r1>[\s\S]*C1 Ali#a1/);
    assert.match(embed.description ?? "", /3 hükmen, 3 erteleme/);
    const buttons = buildLeagueCardButtons(league)[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id);
    assert.deepEqual(buttons, [LIG_IDS.edit(4), LIG_IDS.start(4)]);
  });

  it("devam eden ligde Takım Kapat + Takım Geçir; kapalı slot yoksa Geçir pasif; kapalı/devredilmiş slotlar kartta", () => {
    const active = { ...league, status: "active" as const };
    const rows = buildLeagueCardButtons(active, 0)[0]!.toJSON().components as Array<{ custom_id: string; disabled?: boolean }>;
    assert.deepEqual(rows.map((c) => c.custom_id), [LIG_IDS.close(4), LIG_IDS.replace(4)]);
    assert.equal(rows[1]!.disabled, true);
    assert.equal((buildLeagueCardButtons(active, 1)[0]!.toJSON().components[1] as { disabled?: boolean }).disabled, false);
    assert.deepEqual(buildLeagueCardButtons({ ...league, status: "finished" }), []);

    const embed = buildLeagueCard(active, [
      { ...kartal, id: 2, name: "Eski", slotStatus: "replaced", replacedByName: "Yeni" },
      { ...kartal, id: 3, name: "Yeni", replacesName: "Eski" },
      { ...kartal, id: 4, name: "Kapanan", slotStatus: "closed" },
    ]).toJSON();
    const names = embed.fields?.map((f) => f.name) ?? [];
    assert.deepEqual(names, ["Yeni (↔ Eski yerine)", "⛔ Kapanan (kapandı)"], "devredilmiş satır gizli; yeni ve kapalı işaretli");
    assert.match(embed.description ?? "", /1 kapalı slot/);
  });
});
