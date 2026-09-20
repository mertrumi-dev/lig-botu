import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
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
    assert.deepEqual(ids, [YETKILI_IDS.player, YETKILI_IDS.team, YETKILI_IDS.teamIdentity, "lig:panel", YETKILI_IDS.manage, YETKILI_IDS.list, YETKILI_IDS.channels, YETKILI_IDS.rules]);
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

describe("kanal ayarları formu", () => {
  const settings = {
    guildId: "g",
    staffChannelId: "c1",
    staffRoleId: null,
    registeredRoleId: null,
    logChannelId: null,
    captainRoleId: null,
    idChannelId: "c3",
    resultReviewChannelId: null,
    resultsChannelId: "c5",
    goalEmoji: null,
    assistEmoji: null,
    csEmoji: null,
    scheduleChannelId: "c6",
    dailyMatchesChannelId: null,
    kingsChannelId: null,
    rulesChannelId: null,
    rulesMessageId: null,
    announceChannelId: null,
    potwChannelId: null,
    totwChannelId: "c9",
  };
  type Comp = { component: { type: number; custom_id: string; required?: boolean; default_values?: Array<{ id: string }> } };
  const comps = (group: "genel" | "mac" | "krallik") => buildChannelsModal(settings, group).toJSON().components as unknown as Comp[];
  const rows = (group: "genel" | "mac" | "krallik") => comps(group).map((c) => [c.component.type, c.component.custom_id, (c.component.default_values ?? []).map((d) => d.id)]);

  it("her grup için kanal seçicileri üretir (en fazla 5), mevcut kanal seçili gelir; duyuru kanalı isteğe bağlı", () => {
    assert.deepEqual(rows("genel"), [
      [ComponentType.ChannelSelect, "staffChannelId", ["c1"]],
      [ComponentType.ChannelSelect, "logChannelId", []],
      [ComponentType.ChannelSelect, "idChannelId", ["c3"]],
      [ComponentType.ChannelSelect, "rulesChannelId", []],
      [ComponentType.ChannelSelect, "announceChannelId", []],
    ]);
    const announce = comps("genel").find((c) => c.component.custom_id === "announceChannelId")!;
    assert.equal(announce.component.required, false, "isteğe bağlı kanal boş bırakılabilir");
    assert.notEqual(comps("genel").find((c) => c.component.custom_id === "staffChannelId")!.component.required, false);
    assert.deepEqual(rows("mac"), [
      [ComponentType.ChannelSelect, "resultReviewChannelId", []],
      [ComponentType.ChannelSelect, "resultsChannelId", ["c5"]],
      [ComponentType.ChannelSelect, "scheduleChannelId", ["c6"]],
      [ComponentType.ChannelSelect, "dailyMatchesChannelId", []],
    ]);
    assert.deepEqual(rows("krallik"), [
      [ComponentType.ChannelSelect, "kingsChannelId", []],
      [ComponentType.ChannelSelect, "potwChannelId", []],
      [ComponentType.ChannelSelect, "totwChannelId", ["c9"]],
    ]);
    assert.equal(comps("krallik").find((c) => c.component.custom_id === "totwChannelId")!.component.required, false, "haftanın takımı kanalı isteğe bağlı");
    assert.ok(rows("genel").length <= 5 && rows("mac").length <= 5 && rows("krallik").length <= 5, "Discord form sınırı");
  });
  it("grup seçici üç buton verir", () => {
    const row = buildChannelGroupChooser().components[0]!.toJSON();
    assert.deepEqual(row.components.map((c) => (c as { custom_id: string }).custom_id), ["yetkili:kanal:genel", "yetkili:kanal:mac", "yetkili:kanal:krallik"]);
  });
});
