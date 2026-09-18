import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
import { YETKILI_FIELDS, YETKILI_IDS, buildPermissionModal, buildPlayerModal, buildYetkiliPanel } from "../src/yetkili/panel.ts";
import { PERMISSION_KEYS } from "../src/yetkili/permissions.ts";

interface LabelJson {
  type: number;
  component: { type: number; custom_id: string; min_values?: number; max_values?: number; required?: boolean; options?: unknown[] };
}

describe("yetkili paneli", () => {
  it("panel butonları doğru customId ile üretilir", () => {
    const panel = buildYetkiliPanel();
    const ids = panel.components.flatMap((row) => row.toJSON().components.map((c) => (c as { custom_id: string }).custom_id));
    assert.deepEqual(ids, [YETKILI_IDS.player, YETKILI_IDS.manage, YETKILI_IDS.list]);
    assert.equal(panel.embeds.length, 1);
  });

  it("oyuncu formu: oyuncu zorunlu, isim ve ID isteğe bağlı", () => {
    const comps = buildPlayerModal().toJSON().components as unknown as LabelJson[];
    assert.deepEqual(
      comps.map((c) => [c.component.type, c.component.custom_id]),
      [
        [ComponentType.UserSelect, YETKILI_FIELDS.player],
        [ComponentType.TextInput, YETKILI_FIELDS.name],
        [ComponentType.TextInput, YETKILI_FIELDS.id],
      ],
    );
    assert.equal(comps[1]!.component.required, false);
    assert.equal(comps[2]!.component.required, false);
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
