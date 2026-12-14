import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { errorDetail, genericError } from "../src/discord/interactions.ts";

describe("Beklenmeyen hata kartı", () => {
  it("Discord hatasında kod ve mesaj yazılır", () => {
    const err = Object.assign(new Error("Invalid Form Body\ndata.components[0].components[4].emoji.name[BUTTON_COMPONENT_INVALID_EMOJI]: Invalid emoji"), { name: "DiscordAPIError", code: 50035 });
    assert.equal(errorDetail(err), "Discord 50035: Invalid Form Body data.components[0].components[4].emoji.name[BUTTON_COMPONENT_INVALID_EMOJI]: Invalid emoji");
    const desc = genericError(err).embeds[0]!.toJSON().description!;
    assert.match(desc, /Hata ayrıntısı: `Discord 50035/);
  });

  it("diğer hatalarda ad + mesaj; uzun mesaj kısalır, ters tırnak bozulmaz", () => {
    assert.equal(errorDetail(new TypeError("x is undefined")), "TypeError: x is undefined");
    assert.equal(errorDetail(new Error("a".repeat(500)))!.length, 300);
    assert.doesNotMatch(genericError(new Error("`kod`")).embeds[0]!.toJSON().description!.split("Hata ayrıntısı: ")[1]!.slice(1, -1), /`/);
  });

  it("Error olmayan atılan değerde ayrıntı yok", () => {
    assert.equal(errorDetail("x"), null);
    assert.doesNotMatch(genericError("x").embeds[0]!.toJSON().description!, /ayrıntısı/);
  });
});

