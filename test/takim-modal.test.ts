import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
import { buildTeamModal } from "../src/discord/components/takim.ts";
import { TAKIM_FIELDS } from "../src/takim/staffMessage.ts";

interface LabelJson {
  type: number;
  label: string;
  component: { type: number;
  custom_id: string;
  min_values?: number;
  max_values?: number;
  required?: boolean;
  value?: string;
  default_values?: Array<{ id: string }> };
}

function labels(customId: string, d: Parameters<typeof buildTeamModal>[2]): LabelJson[] {
  return buildTeamModal(customId, "Başlık", d).toJSON().components as unknown as LabelJson[];
}

describe("takım formu (modal)", () => {
  it("tam 5 alan üretir ve Discord builder doğrulamasından geçer", () => {
    const comps = labels("takim:form", { c1: ["u1"] });
    assert.equal(comps.length, 5);
    assert.ok(comps.every((c) => c.type === ComponentType.Label));
    assert.deepEqual(
      comps.map((c) => c.component.custom_id),
      [TAKIM_FIELDS.name, TAKIM_FIELDS.logo, TAKIM_FIELDS.c1, TAKIM_FIELDS.c2, TAKIM_FIELDS.players],
    );
    assert.equal(comps[1]!.component.type, ComponentType.FileUpload);
    assert.equal(comps[2]!.component.type, ComponentType.UserSelect);
    assert.equal(comps[4]!.component.min_values, 2);
    assert.equal(comps[4]!.component.max_values, 5);
  });

  it("yeni başvuruda logo alanı Discord'da isteğe bağlı (eski uygulamalar; zorunluluğu bot denetler), C1 varsayılan olarak gönderen", () => {
    const comps = labels("takim:form", { c1: ["u1"] });
    assert.equal(comps[1]!.component.required, false);
    assert.equal(comps[1]!.component.min_values, 0);
    assert.deepEqual(comps[2]!.component.default_values?.map((v) => v.id), ["u1"]);
    assert.equal(comps[3]!.component.default_values, undefined);
  });

  it("düzenlemede logo isteğe bağlı ve mevcut değerler dolu gelir", () => {
    const comps = labels("takim:editform:7", {
      name: "Kartal FC",
      c1: ["u1"],
      c2: ["u2"],
      players: ["u3", "u4", "u5"],
      logoOptional: true,
    });
    assert.equal(comps[0]!.component.value, "Kartal FC");
    assert.equal(comps[1]!.component.required, false);
    assert.equal(comps[1]!.component.min_values, 0);
    assert.deepEqual(comps[3]!.component.default_values?.map((v) => v.id), ["u2"]);
    assert.deepEqual(comps[4]!.component.default_values?.map((v) => v.id), ["u3", "u4", "u5"]);
  });
});

