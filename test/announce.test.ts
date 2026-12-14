import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSeasonTeamsAnnouncement,
  buildTeamRenamedAnnouncement,
  buildTeamReplacedAnnouncement,
} from "../src/lig/announce.ts";

describe("duyuru metinleri (TYL pl・duyuru biçimi)", () => {
  const team = { name: "Gangsta Paradise", roleId: "r1", captainIds: ["c1", "c2"] };

  it("ad ve logo değişikliği: eski → yeni, kaptanlar ve takım rolü etiketli, logo küçük resim", () => {
    const m = buildTeamRenamedAnnouncement("Shenzhen CF", team, { name: true, logo: true }, "logo-3.png");
    assert.equal(m.content, "<@c1> <@c2> <@&r1>");
    const e = m.embeds[0]!.toJSON();
    assert.equal(e.description, "**Shenzhen CF** takım adını ve logosunu **Gangsta Paradise** olarak güncellemiştir.");
    assert.equal(e.thumbnail?.url, "attachment://logo-3.png");
    assert.match(buildTeamRenamedAnnouncement("Shenzhen CF", team, { name: true, logo: false }, null).embeds[0]!.toJSON().description ?? "", /takım adını \*\*Gangsta Paradise\*\*/);
    const onlyLogo = buildTeamRenamedAnnouncement("Gangsta Paradise", team, { name: false, logo: true }, null).embeds[0]!.toJSON();
    assert.equal(onlyLogo.description, "**Gangsta Paradise** logosunu güncellemiştir.");
    assert.equal(onlyLogo.thumbnail, undefined);
  });

  it("takım geçişi: kapanan yerine yeni takım, lig adıyla", () => {
    const m = buildTeamReplacedAnnouncement("Premier Lig", "Lothbrok", { name: "Zenit", roleId: null, captainIds: ["a", "b"] }, null);
    assert.equal(m.content, "<@a> <@b>");
    assert.equal(m.embeds[0]!.toJSON().description, "**Lothbrok** takımı yerine **Zenit** takımı **Premier Lig** ligine dahil olmuştur.");
  });

  it("sezon takımları: başlık, takım başına kaptanlar, içerikte takım rolleri", () => {
    const m = buildSeasonTeamsAnnouncement("Premier Lig", 15, [team, { name: "Inter", roleId: null, captainIds: [] }]);
    assert.equal(m.content, "<@&r1>");
    const e = m.embeds[0]!.toJSON();
    assert.equal(e.title, "🏆 Premier Lig — 15. Sezon Takımları");
    assert.match(e.description ?? "", /2 takım/);
    assert.match(e.description ?? "", /• \*\*Gangsta Paradise\*\* — <@c1> · <@c2>/);
    assert.match(e.description ?? "", /• \*\*Inter\*\* — kaptan yok/);
  });
});

