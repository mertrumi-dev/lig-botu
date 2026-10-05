import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
import type { League } from "../src/db/leagues.ts";
import { missingLeagueChannels } from "../src/lig/channels.ts";
import { LIG_FIELDS, LIG_IDS, buildLeagueCard, buildLeagueCardButtons, buildLeagueChannelChooser, buildLeagueChannelsModal, buildLeagueManager, buildLeagueModal } from "../src/lig/panel.ts";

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
  liveStandingsMessageId: null,
  liveKingsMessageId: null,
  forfeitRightsChannelId: null,
  postponeRightsChannelId: null,
  liveForfeitRightsMessageId: null,
  livePostponeRightsMessageId: null,
  finishedAt: null,
  createdAt: "2026-09-18T00:00:00Z",
  resultReviewChannelId: null, resultsChannelId: null, scheduleChannelId: null, dailyMatchesChannelId: null, kingsChannelId: null, potwChannelId: null, totwChannelId: null, announceChannelId: null, transferChannelId: null, releaseChannelId: null, transferOpen: false, transferMessageId: null, cupId: null,
};

interface LabelJson {
  component: { type: number; custom_id: string; value?: string; options?: Array<{ value: string; description?: string; default?: boolean }>; default_values?: Array<{ id: string }> };
}

describe("lig kanalları", () => {
  it("kart butonları: bekleyen ligde Kanallar butonu; eksik zorunlu kanallar listelenir", () => {
    const ids = buildLeagueCardButtons(league).flatMap((row) => row.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    assert.deepEqual(ids, [LIG_IDS.edit(4), LIG_IDS.channels(4), LIG_IDS.start(4), LIG_IDS.transferOpen(4)]);
    const openIds = buildLeagueCardButtons({ ...league, transferOpen: true }).flatMap((row) => row.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    assert.ok(openIds.includes(LIG_IDS.transferClose(4)) && !openIds.includes(LIG_IDS.transferOpen(4)), "dönem açıkken Kapat butonu");
    assert.match(buildLeagueCard({ ...league, transferOpen: true }, []).toJSON().description ?? "", /Transfer dönemi:\*\* 🟢 açık/);
    assert.deepEqual(missingLeagueChannels(league), ["Maç sonuç onay kanalı", "Maç sonuçları kanalı", "Saat ayarlama kanalı", "Günün maçları kanalı", "Krallık kanalı"]);
    const full = { ...league, resultReviewChannelId: "a", resultsChannelId: "b", scheduleChannelId: "c", dailyMatchesChannelId: "d", kingsChannelId: "e" };
    assert.deepEqual(missingLeagueChannels(full), [], "isteğe bağlılar (duyuru, haftanın oyuncusu/takımı, transfer/fesih) aranmaz");
    assert.match(buildLeagueCard(league, []).toJSON().description ?? "", /⚠️ Maç sonuç onay: —/);
    assert.match(buildLeagueCard(full, []).toJSON().description ?? "", /Krallık: <#e>/);
  });

  it("grup seçici dört buton; formlar en fazla 5 alan, mevcut kanal seçili, isteğe bağlılar boş bırakılabilir", () => {
    const chooser = buildLeagueChannelChooser(league);
    assert.deepEqual(chooser.components[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id), [LIG_IDS.channelsGroup(4, "mac"), LIG_IDS.channelsGroup(4, "krallik"), LIG_IDS.channelsGroup(4, "transfer"), LIG_IDS.channelsGroup(4, "haklar")]);
    const transfer = buildLeagueChannelsModal(league, "transfer").toJSON().components as unknown as Comp[];
    assert.deepEqual(transfer.map((c) => [c.component.custom_id, c.component.required === false]), [["transferChannelId", true], ["releaseChannelId", true]]);
    const haklar = buildLeagueChannelsModal({ ...league, forfeitRightsChannelId: "h1" }, "haklar").toJSON().components as unknown as Comp[];
    assert.deepEqual(haklar.map((c) => [c.component.custom_id, c.component.required === false, (c.component.default_values ?? []).map((d) => d.id)]), [
      ["forfeitRightsChannelId", true, ["h1"]], ["postponeRightsChannelId", true, []],
    ]);
    type Comp = { component: { type: number; custom_id: string; required?: boolean; default_values?: Array<{ id: string }> } };
    const withTotw = { ...league, totwChannelId: "t1", resultsChannelId: "r1" };
    const mac = buildLeagueChannelsModal(withTotw, "mac").toJSON();
    assert.equal(mac.custom_id, LIG_IDS.channelsForm(4, "mac"));
    const macComps = mac.components as unknown as Comp[];
    assert.deepEqual(macComps.map((c) => [c.component.custom_id, (c.component.default_values ?? []).map((d) => d.id)]), [
      ["resultReviewChannelId", []], ["resultsChannelId", ["r1"]], ["scheduleChannelId", []], ["dailyMatchesChannelId", []], ["announceChannelId", []],
    ]);
    assert.equal(macComps.find((c) => c.component.custom_id === "announceChannelId")!.component.required, false);
    const krallik = buildLeagueChannelsModal(withTotw, "krallik").toJSON().components as unknown as Comp[];
    assert.deepEqual(krallik.map((c) => [c.component.custom_id, c.component.required === false, (c.component.default_values ?? []).map((d) => d.id)]), [
      ["kingsChannelId", false, []], ["potwChannelId", true, []], ["totwChannelId", true, ["t1"]],
    ]);
    assert.ok(macComps.length <= 5 && krallik.length <= 5, "Discord form sınırı");
  });
});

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
  it("lig yokken yalnızca oluştur butonu; lig varken (devam etse de) oluştur + seçici", () => {
    const none = buildLeagueManager(15, []);
    assert.equal(none.components.length, 1);
    const ids = (m: ReturnType<typeof buildLeagueManager>) => m.components.map((r) => (r.toJSON().components[0] as { custom_id: string }).custom_id);
    const some = buildLeagueManager(15, [{ league: { ...league, status: "active" }, teamCount: 2 }]);
    assert.deepEqual(ids(some), [LIG_IDS.create, LIG_IDS.select]);
    assert.match(some.embeds[0]!.toJSON().description ?? "", /Süper Lig/);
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
    assert.deepEqual(buttons, [LIG_IDS.edit(4), LIG_IDS.channels(4), LIG_IDS.start(4)]);
  });

  it("devam eden ligde Takım Kapat + Takım Geçir + Telafi Günü (ve yetkili araçları satırı); kapalı slot yoksa Geçir pasif; kapalı/devredilmiş slotlar kartta", () => {
    const active = { ...league, status: "active" as const };
    const rows = buildLeagueCardButtons(active, 0)[0]!.toJSON().components as Array<{ custom_id: string; disabled?: boolean }>;
    assert.deepEqual(rows.map((c) => c.custom_id), [LIG_IDS.channels(4), LIG_IDS.close(4), LIG_IDS.replace(4), LIG_IDS.makeup(4)]);
    assert.equal(rows[2]!.disabled, true);
    assert.equal((buildLeagueCardButtons(active, 1)[0]!.toJSON().components[2] as { disabled?: boolean }).disabled, false);
    assert.equal(buildLeagueCardButtons(active, 0).length, 3, "ikinci satır: yetkili araçları; üçüncü: transfer dönemi");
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
