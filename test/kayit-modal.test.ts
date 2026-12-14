import assert from "node:assert/strict";
import { test } from "node:test";
import { buildManualModal, buildRegistrationModal } from "../src/discord/components/kayit.ts";
import { buildYetkiliPanel } from "../src/yetkili/panel.ts";

test("kayıt ve manuel kayıt formları Discord sınırlarına uyar; ekran görüntüsü alanı isteğe bağlı", () => {
  for (const modal of [buildRegistrationModal(), buildManualModal()]) {
    const json = modal.toJSON() as { title: string;
    components: { label: string;
    component: { type: number;
    required?: boolean;
    min_values?: number } }[] };
    assert.ok(json.title.length <= 45);
    const upload = json.components.find((c) => c.component.type === 19);
    assert.ok(upload, "dosya alanı var");
    assert.equal(upload.component.required, false);
    assert.equal(upload.component.min_values, 0);
    for (const c of json.components) assert.ok(c.label.length <= 45);
  }
});

test("yetkili panelinde Manuel Kayıt butonu var ve satırlar ≤ 5 buton", () => {
  const panel = buildYetkiliPanel();
  const ids = panel.components.flatMap((r) => r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")));
  assert.ok(ids.includes("kayit:manual"));
  for (const r of panel.components) assert.ok(r.toJSON().components.length <= 5);
  assert.ok(panel.embeds[0]!.toJSON().description!.length <= 4096);
});

