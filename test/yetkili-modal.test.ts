import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType, ModalSubmitFields } from "discord.js";
import { optionalSelectValues } from "../src/discord/components/yetkili.ts";
import {
  TEAM_PICKER_MAX,
  YETKILI_FIELDS,
  YETKILI_IDS,
  buildPermissionModal,
  buildPlayerModal,
  buildChannelGroupChooser,
  buildChannelsModal,
  buildRosterModal,
  buildTeamPicker,
  buildTeamIdentityModal,
  buildYetkiliPanel,
} from "../src/yetkili/panel.ts";
import { PERMISSION_KEYS } from "../src/yetkili/permissions.ts";

interface LabelJson {
  type: number;
  component: { type: number; custom_id: string; min_values?: number; max_values?: number; required?: boolean; options?: unknown[] };
}

describe("yetkili paneli", () => {
  it("panel butonları doğru customId ile üretilir", () => {
    const panel = buildYetkiliPanel();
    const ids = panel.components.flatMap((row) => row.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    assert.deepEqual(ids, [YETKILI_IDS.player, YETKILI_IDS.team, YETKILI_IDS.teamIdentity, "lig:panel", "kupa:panel", YETKILI_IDS.manage, YETKILI_IDS.list, YETKILI_IDS.channels, YETKILI_IDS.rules, "kayit:manual", "transfer:zorunlu", "transfer:zfesih", "elo:kur:elo", "elo:ceza:elo", "elo:sifirla:elo", "elo:kur:ranked", "elo:ceza:ranked", "elo:sifirla:ranked"]);
    assert.equal(panel.embeds.length, 1);
  });

  it("takım seçici en fazla 25 seçenek gösterir ve fazlasında uyarır", () => {
    const teams = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: `Takım ${i + 1}`, status: "pending" as const, size: 4 }));
    const picker = buildTeamPicker(15, teams);
    const select = picker.components[0]!.toJSON().components[0] as { custom_id: string; options: Array<{ value: string }> };
    assert.equal(select.custom_id, YETKILI_IDS.teamSelect);
    assert.equal(select.options.length, TEAM_PICKER_MAX);
    assert.equal(select.options[0]!.value, "1");
    assert.match(picker.embeds[0]!.toJSON().description ?? "", /30 takım/);
    assert.doesNotMatch(buildTeamPicker(15, teams.slice(0, 3)).embeds[0]!.toJSON().description ?? "", /⚠️/);
    const identity = buildTeamPicker(15, teams.slice(0, 3), "identity");
    assert.equal((identity.components[0]!.toJSON().components[0] as { custom_id: string }).custom_id, YETKILI_IDS.teamIdentitySelect);
    assert.match(identity.embeds[0]!.toJSON().title ?? "", /Takım Adı \/ Logo/);
  });

  it("takım adı / logo formu: ad mevcut değerle dolu, logo isteğe bağlı", () => {
    const app = {
      id: 7, seasonId: 1, guildId: "g", name: "Kartal FC", logoPath: "teams/x.png", submittedBy: "u1", status: "approved" as const,
      roleId: null, emojiId: null, staffMessageId: null, decidedBy: null, decidedAt: null, rejectReason: null, createdAt: "x",
    };
    const modal = buildTeamIdentityModal(app).toJSON();
    assert.equal(modal.custom_id, YETKILI_IDS.teamIdentityForm(7));
    const comps = modal.components as unknown as Array<{ component: { type: number; custom_id: string; value?: string; required?: boolean } }>;
    assert.deepEqual(comps.map((c) => [c.component.type, c.component.custom_id]), [[ComponentType.TextInput, YETKILI_FIELDS.teamName], [ComponentType.FileUpload, YETKILI_FIELDS.teamLogo]]);
    assert.equal(comps[0]!.component.value, "Kartal FC");
    assert.equal(comps[1]!.component.required, false);
  });

  it("kadro formu: C1, C2, oyuncular mevcut kadroyla dolu gelir", () => {
    const roster = [
      { playerId: 1, role: "c1" as const, discordUserId: "u1", gameName: "A", gameId: "#a" },
      { playerId: 2, role: "c2" as const, discordUserId: "u2", gameName: "B", gameId: "#b" },
      { playerId: 3, role: "player" as const, discordUserId: "u3", gameName: "C", gameId: "#c" },
      { playerId: 4, role: "player" as const, discordUserId: "u4", gameName: "D", gameId: "#d" },
    ];
    const modal = buildRosterModal(7, "Kartal FC", roster).toJSON();
    assert.equal(modal.custom_id, YETKILI_IDS.teamForm(7));
    const comps = modal.components as unknown as Array<{ component: { type: number; custom_id: string; default_values?: Array<{ id: string }> } }>;
    assert.deepEqual(
      comps.map((c) => [c.component.type, c.component.custom_id, (c.component.default_values ?? []).map((d) => d.id)]),
      [
        [ComponentType.UserSelect, YETKILI_FIELDS.c1, ["u1"]],
        [ComponentType.UserSelect, YETKILI_FIELDS.c2, ["u2"]],
        [ComponentType.UserSelect, YETKILI_FIELDS.players, ["u3", "u4"]],
      ],
    );
  });

  it("kadro formu: fesihle tek oyuncu kalan takımda dolu gelen seçim en az seçimden az olmaz (form açılır)", () => {
    type Players = { component: { custom_id: string; min_values?: number; max_values?: number; default_values?: Array<{ id: string }> } };
    const playersOf = (roster: Parameters<typeof buildRosterModal>[2]) =>
      (buildRosterModal(7, "Kartal FC", roster).toJSON().components as unknown as Players[]).find((c) => c.component.custom_id === YETKILI_FIELDS.players)!.component;
    const c1 = { playerId: 1, role: "c1" as const, discordUserId: "u1", gameName: "A", gameId: "#a" };
    const c2 = { playerId: 2, role: "c2" as const, discordUserId: "u2", gameName: "B", gameId: "#b" };
    const one = playersOf([c1, c2, { playerId: 3, role: "player", discordUserId: "u3", gameName: "C", gameId: "#c" }]);
    assert.deepEqual([one.min_values, one.max_values, (one.default_values ?? []).map((d) => d.id)], [1, 5, ["u3"]]);
    const none = playersOf([c1, c2]);
    assert.deepEqual([none.min_values, none.default_values ?? []], [2, []], "boş kadroda kural aynı");
    for (const p of [one, none]) assert.ok((p.default_values ?? []).length === 0 || (p.default_values ?? []).length >= p.min_values!);
  });

  it("oyuncu formu: oyuncu zorunlu; isim, ID ve mevki isteğe bağlı", () => {
    const comps = buildPlayerModal().toJSON().components as unknown as LabelJson[];
    assert.deepEqual(
      comps.map((c) => [c.component.type, c.component.custom_id]),
      [
        [ComponentType.UserSelect, YETKILI_FIELDS.player],
        [ComponentType.TextInput, YETKILI_FIELDS.name],
        [ComponentType.TextInput, YETKILI_FIELDS.id],
        [ComponentType.StringSelect, YETKILI_FIELDS.position],
      ],
    );
    assert.equal(comps[1]!.component.required, false);
    assert.equal(comps[2]!.component.required, false);
    assert.equal((comps[3]!.component as { min_values?: number }).min_values, 0, "mevki boş bırakılabilir");
    assert.equal(comps[3]!.component.required, false, "isteğe bağlı seçim menüsü required=false olmalı (yoksa Discord formu reddeder)");
  });

  it("formlardaki en az 0 seçimli her menü/dosya alanı isteğe bağlıdır (required=false)", () => {
    for (const modal of [buildPlayerModal(), buildPermissionModal(), buildTeamIdentityModal({ id: 1, name: "X" } as never)]) {
      for (const c of modal.toJSON().components as unknown as LabelJson[]) {
        const comp = c.component as { min_values?: number; required?: boolean; custom_id: string };
        if (comp.min_values === 0) assert.equal(comp.required, false, `${comp.custom_id} min_values=0 ama required=false değil`);
      }
    }
  });

  it("yetki formu: kişi seçimi + isteğe bağlı çoklu yetki listesi", () => {
    const comps = buildPermissionModal().toJSON().components as unknown as LabelJson[];
    assert.equal(comps.length, 2);
    assert.equal(comps[0]!.component.type, ComponentType.UserSelect);
    assert.equal(comps[0]!.component.custom_id, YETKILI_FIELDS.user);
    const select = comps[1]!.component;
    assert.equal(select.type, ComponentType.StringSelect);
    assert.equal(select.custom_id, YETKILI_FIELDS.permissions);
    assert.equal(select.min_values, 0, "hiçbir yetki seçmeden gönderilebilmeli (hepsini alma)");
    assert.equal(select.required, false);
    assert.equal(select.max_values, PERMISSION_KEYS.length);
    assert.equal(select.options?.length, PERMISSION_KEYS.length);
  });
});

describe("kanal ayarları formu (sunucu geneli: genel + ELO + Ranked)", () => {
  const settings = {
    guildId: "g",
    staffChannelId: "c1",
    staffRoleId: null,
    registeredRoleId: null,
    logChannelId: null,
    captainRoleId: null,
    idChannelId: "c3",
    goalEmoji: null,
    assistEmoji: null,
    csEmoji: null,
    rulesChannelId: null,
    rulesMessageId: null,
    rulesMessageIds: null,
    eloQueueChannelId: null, rankedChannelId: null, eloMatchChannelId: null, eloResultsChannelId: null, eloLeaderboardChannelId: null, eloQueueMessageId: null, rankedMessageId: null, eloLeaderboardMessageId: null, rankedMatchChannelId: null, rankedResultsChannelId: null, rankedLeaderboardChannelId: null, rankedLeaderboardMessageId: null,
  };
  type Comp = { component: { type: number; custom_id: string; required?: boolean; default_values?: Array<{ id: string }> } };

  it("yalnızca genel kanallar (yetkili, log, ID, kurallar); mevcut kanal seçili gelir; maç/krallık kanalları burada yok", () => {
    const modal = buildChannelsModal(settings, "genel").toJSON();
    assert.equal(modal.custom_id, YETKILI_IDS.channelsForm("genel"));
    const comps = modal.components as unknown as Comp[];
    assert.deepEqual(
      comps.map((c) => [c.component.type, c.component.custom_id, (c.component.default_values ?? []).map((d) => d.id)]),
      [
        [ComponentType.ChannelSelect, "staffChannelId", ["c1"]],
        [ComponentType.ChannelSelect, "logChannelId", []],
        [ComponentType.ChannelSelect, "idChannelId", ["c3"]],
        [ComponentType.ChannelSelect, "rulesChannelId", []],
      ],
    );
    // ELO ve Ranked ayrı sistemler: ayrı formlar, ayrı kanallar (hepsi isteğe bağlı).
    const elo = buildChannelsModal(settings, "elo").toJSON().components as unknown as Comp[];
    assert.deepEqual(elo.map((c) => [c.component.custom_id, c.component.required === false]), [
      ["eloQueueChannelId", true], ["eloMatchChannelId", true], ["eloResultsChannelId", true], ["eloLeaderboardChannelId", true],
    ]);
    const ranked = buildChannelsModal(settings, "ranked").toJSON().components as unknown as Comp[];
    assert.deepEqual(ranked.map((c) => [c.component.custom_id, c.component.required === false]), [
      ["rankedChannelId", true], ["rankedMatchChannelId", true], ["rankedResultsChannelId", true], ["rankedLeaderboardChannelId", true],
    ]);
    assert.ok(elo.length <= 5 && ranked.length <= 5, "Discord form sınırı");
    const row = buildChannelGroupChooser().components[0]!.toJSON();
    assert.deepEqual(row.components.map((c) => (c as { custom_id: string }).custom_id), ["yetkili:kanal:genel", "yetkili:kanal:elo", "yetkili:kanal:ranked"]);
  });
});

describe("isteğe bağlı seçim menüsü gönderimi", () => {
  const label = (component: Record<string, unknown>) => ({ type: ComponentType.Label, component });
  // Kurucu tip tanımında private; Discord'dan gelen gönderimi taklit etmek için doğrudan çağırıyoruz.
  const Fields = ModalSubmitFields as unknown as new (components: unknown[], resolved: null) => ModalSubmitFields;
  it("seçim yapılmadan gönderilen form çökmez (alan yok ya da values yok → boş liste)", () => {
    // Alan hiç gelmemiş: discord.js getStringSelectValues burada hata fırlatırdı ("Beklenmeyen hata").
    const missing = new Fields([label({ type: ComponentType.TextInput, customId: YETKILI_FIELDS.name, value: "yeni" })], null);
    assert.throws(() => missing.getStringSelectValues(YETKILI_FIELDS.position));
    assert.deepEqual(optionalSelectValues(missing, YETKILI_FIELDS.position), []);
    // Alan var ama values yok: eski kod `undefined[0]` ile çökerdi.
    const noValues = new Fields([label({ type: ComponentType.StringSelect, customId: YETKILI_FIELDS.position })], null);
    assert.deepEqual(optionalSelectValues(noValues, YETKILI_FIELDS.position), []);
    // Normal seçim aynen okunur.
    const chosen = new Fields([label({ type: ComponentType.StringSelect, customId: YETKILI_FIELDS.position, values: ["fw"] })], null);
    assert.deepEqual(optionalSelectValues(chosen, YETKILI_FIELDS.position), ["fw"]);
  });
});
