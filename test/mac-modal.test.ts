import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComponentType } from "discord.js";
import type { MatchReport } from "../src/db/reports.ts";
import { DISPUTE_EVIDENCE_MAX, ITIRAZ_FIELDS, buildDisputeModal } from "../src/mac/dispute.ts";
import { SCREENSHOTS_REQUIRED, VIDEOS_MAX } from "../src/mac/validation.ts";
import { MAC_FIELDS, buildScoreModal, buildVideoModal } from "../src/mac/view.ts";

interface LabelJson {
  label: string;
  component: { type: number; custom_id: string; min_values?: number; max_values?: number; required?: boolean };
}

const home = { id: 1, name: "Ev Sahibi", roleId: null, captainIds: [] };
const away = { id: 2, name: "Deplasman", roleId: null, captainIds: [] };

function fileField(modal: { toJSON(): unknown }, customId: string): LabelJson["component"] {
  const json = modal.toJSON() as { title: string; components: LabelJson[] };
  assert.ok(json.title.length <= 45);
  for (const c of json.components) assert.ok(c.label.length <= 45);
  const field = json.components.find((c) => c.component.custom_id === customId)?.component;
  assert.ok(field, `${customId} alanı var`);
  assert.equal(field.type, ComponentType.FileUpload);
  return field;
}

// Dosya alanını göstermeyen eski Discord uygulamalarında zorunlu dosya alanı formu "Bir hata oluştu" diye takıyor:
// alanlar Discord'da isteğe bağlı, dosya sayısını bot denetler (en fazla sınırı aynı kalır).
describe("maç sonucu / KK videosu / itiraz formlarında dosya alanı Discord'da isteğe bağlı", () => {
  it("sonuç formu: iki yarı ekran görüntüsü", () => {
    const f = fileField(buildScoreModal(10, home, away), MAC_FIELDS.screenshots);
    assert.deepEqual([f.required, f.min_values, f.max_values], [false, 0, SCREENSHOTS_REQUIRED]);
  });
  it("KK videosu formu", () => {
    const f = fileField(buildVideoModal(5, home), MAC_FIELDS.videos);
    assert.deepEqual([f.required, f.min_values, f.max_values], [false, 0, VIDEOS_MAX]);
  });
  it("itiraz formu: kanıt", () => {
    const report = { id: 3, homeScore: 2, awayScore: 1 } as MatchReport;
    const f = fileField(buildDisputeModal(report, home, away), ITIRAZ_FIELDS.evidence);
    assert.deepEqual([f.required, f.min_values, f.max_values], [false, 0, DISPUTE_EVIDENCE_MAX]);
  });
});
