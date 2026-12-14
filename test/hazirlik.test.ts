import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  HzError,
  cancelSearch,
  cleanTeamName,
  closeMatch,
  expireSearches,
  findMatch,
  isMatchSide,
  listOpenSearches,
  openSearchOf,
  pickPassword,
  staleOpenMatches,
  startSearch,
  teamKey,
} from "../src/db/hazirlik.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { componentHandlers } from "../src/discord/components/index.ts";
import { slashCommands } from "../src/discord/commands/index.ts";
import { ELO_RANKED_ACTIVE } from "../src/elo/season.ts";
import { renderScrimMatchImage, renderScrimSearchImage } from "../src/gorsel/hazirlik.ts";
import {
  MATCH_RULES,
  SEARCH_RULES,
  buildDmEmbed,
  buildMatchEmbed,
  chatContent,
  hzRoomName,
  matchContent,
  searchContent,
  threadName,
} from "../src/hazirlik/view.ts";
import { setLevel } from "../src/logger.ts";

const G = "1000";

describe("hazırlık maçı: arama ve eşleşme (veritabanı)", () => {
  let dir: string;
  let db: Database;
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-hz-test-"));
    db = openDatabase(dir);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => db.exec("DELETE FROM scrim_matches; DELETE FROM scrim_searches;"));

  it("ilk arayan bekler, ikinci arayan onunla eşleşir; ilk arayan oda kurucu", () => {
    const a = startSearch(db, G, "u1", "Kartal FC");
    assert.equal(a.kind, "searching");
    const b = startSearch(db, G, "u2", "Aslan SK");
    assert.equal(b.kind, "matched");
    if (b.kind !== "matched") return;
    assert.equal(b.match.host.userId, "u1");
    assert.equal(b.match.guest.userId, "u2");
    assert.equal(b.match.host.status, "matched");
    assert.equal(b.match.guest.status, "matched");
    assert.match(b.match.password, /^[1-9]\d$/, "2 haneli şifre");
    assert.deepEqual(listOpenSearches(db, G), [], "eşleşen aramalar kapanır");
  });

  it("kişi başına ve takım adı başına tek açık arama (çift gönderim)", () => {
    startSearch(db, G, "u1", "Kartal FC");
    assert.throws(() => startSearch(db, G, "u1", "Başka"), (e: unknown) => e instanceof HzError, "aynı kişi iki arama açamaz");
    assert.throws(() => startSearch(db, G, "u3", "  kartal   fc "), (e: unknown) => e instanceof HzError, "aynı takım adı (büyük/küçük harf, boşluk) iki kez aranamaz");
    assert.equal(listOpenSearches(db, G).length, 1, "hata sonrası yarım kayıt kalmaz");
  });

  it("durdurma tek sefer çalışır; durdurulan arama eşleşmez", () => {
    const a = startSearch(db, G, "u1", "Bir");
    if (a.kind !== "searching") return assert.fail();
    assert.ok(cancelSearch(db, a.search.id));
    assert.equal(cancelSearch(db, a.search.id), null, "ikinci basış etkisiz");
    assert.equal(startSearch(db, G, "u2", "İki").kind, "searching", "durdurulan arama rakip olmaz");
    assert.equal(openSearchOf(db, G, "u1"), null);
    assert.equal(startSearch(db, G, "u1", "Bir").kind, "matched", "durduran yeniden arayabilir");
  });

  it("süresi dolan arama düşer; eski açık maçlar bulunur; kapatma tek sefer", () => {
    const a = startSearch(db, G, "u1", "Bir");
    if (a.kind !== "searching") return assert.fail();
    assert.deepEqual(expireSearches(db, new Date(Date.now() - 60_000)), [], "yeni arama düşmez");
    const expired = expireSearches(db, new Date(Date.now() + 60_000));
    assert.deepEqual(expired.map((x) => x.id), [a.search.id]);
    assert.equal(startSearch(db, G, "u2", "İki").kind, "searching", "düşen arama rakip olmaz");
    const m = startSearch(db, G, "u3", "Üç");
    if (m.kind !== "matched") return assert.fail();
    assert.deepEqual(staleOpenMatches(db, new Date(Date.now() + 60_000)).map((x) => x.id), [m.match.id]);
    assert.ok(closeMatch(db, m.match.id, "u3"));
    assert.equal(closeMatch(db, m.match.id, "u2"), false, "Maç Bitti'ye iki kez basmak etkisiz");
    assert.equal(findMatch(db, m.match.id)!.status, "closed");
    assert.deepEqual(staleOpenMatches(db, new Date(Date.now() + 60_000)), []);
    assert.ok(isMatchSide(m.match, "u2") && isMatchSide(m.match, "u3") && !isMatchSide(m.match, "u1"));
  });

  it("şifre 10-99 arası ve açık maçlarda tekrar etmez", () => {
    for (let i = 0; i < 89; i++) startSearch(db, G, `a${i}`, `T${i}`), startSearch(db, G, `b${i}`, `R${i}`);
    const used = new Set((db.prepare("SELECT password FROM scrim_matches WHERE status = 'open'").all() as Array<{ password: string }>).map((r) => r.password));
    assert.equal(used.size, 89, "89 açık maçın hepsinin şifresi farklı");
    const last = pickPassword(db, G, () => 0);
    assert.ok(!used.has(last) && Number(last) >= 10 && Number(last) <= 99);
  });

  it("takım adı temizlenir: etiket / biçim karakteri taşımaz, en az 2 karakter", () => {
    assert.equal(cleanTeamName("  @everyone  **Kartal**  "), "everyone Kartal");
    assert.equal(teamKey("KARTAL  Fc"), teamKey("kartal fc"));
    assert.throws(() => startSearch(db, G, "u9", "@"), (e: unknown) => e instanceof HzError);
  });
});

describe("hazırlık maçı: mesajlar ve görseller", () => {
  const search = (id: number, userId: string, teamName: string) => ({ id, guildId: G, userId, teamName, status: "matched" as const, messageId: null, matchId: 7, createdAt: "x" });
  const m = { id: 7, guildId: G, host: search(1, "111", "Kartal"), guest: search(2, "222", "Aslan"), password: "42", status: "open" as const, messageId: null, threadId: null, createdAt: "x" };

  it("şifre yalnızca DM'de; kanal, sohbet ve konu kartında yazmaz", () => {
    const pub = [matchContent(m), chatContent(m, "999"), JSON.stringify(buildMatchEmbed(m).toJSON()), threadName(m)];
    for (const t of pub) assert.doesNotMatch(t, /\b42\b/, `şifre sızdı: ${t}`);
    assert.match(chatContent(m, "999"), /<@111>.*<@222>/s, "sohbette iki taraf etiketli");
    assert.match(chatContent(m, "999"), /<#999>/);
    const dmHost = JSON.stringify(buildDmEmbed(m, "111", null).toJSON());
    const dmGuest = JSON.stringify(buildDmEmbed(m, "222", null).toJSON());
    assert.match(dmHost, /Şifre: \*\*42\*\*/);
    assert.match(dmHost, /Odayı \*\*sen\*\* kuruyorsun/);
    assert.match(dmGuest, /Odayı \*\*Kartal\*\*/);
    assert.equal(hzRoomName(7), "TYL HZ #7");
  });

  it("arama mesajı TYL HZ rolünü etiketler (rol ayarlıysa)", () => {
    assert.match(searchContent(m.host, "555"), /^<@&555>/);
    assert.doesNotMatch(searchContent(m.host, null), /<@&/);
  });

  it("arama ve eşleşme görselleri çizilir", async () => {
    const a = await renderScrimSearchImage({ teamName: "Kartal FC", rules: SEARCH_RULES });
    const b = await renderScrimMatchImage({ matchId: 7, hostTeam: "Kartal FC", guestTeam: "Çok Uzun Takım Adı Spor Kulübü", hostName: "Mert", guestName: "Kaan", roomName: hzRoomName(7), rules: MATCH_RULES });
    for (const png of [a, b]) assert.equal(png.readUInt32BE(0), 0x89504e47);
  });
});

describe("ELO / Ranked bu sezon kapalı", () => {
  it("/elo ve /rank kaydedilmez; hazırlık butonları kendi önekiyle yönlenir", () => {
    assert.equal(ELO_RANKED_ACTIVE, false);
    const names = slashCommands.map((c) => c.data.name);
    assert.ok(!names.includes("elo") && !names.includes("rank"));
    assert.ok(componentHandlers.some((h) => h.prefix === "hz"));
  });
});

