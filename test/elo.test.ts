import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  EloError,
  acceptParty,
  activePartyOf,
  addPenalty,
  banUntil,
  cancelEloMatch,
  closeParty,
  createEloMatch,
  createParty,
  expireIdleQueue,
  finalizeEloMatch,
  findEloMatch,
  findParty,
  getRating,
  joinRushQueue,
  leaderboard,
  leaveQueue,
  listQueue,
  matchPlayers,
  matchesToday,
  openMatchOf,
  partyReady,
  pickRoomPassword,
  rankOf,
  recentMatchesOf,
  reportEloMatch,
  resetEloSeason,
  searchingParties,
  startSearching,
  stopSearching,
  voteEloMatch,
} from "../src/db/elo.ts";
import { openDatabase, type Database } from "../src/db/index.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { lobbyChannelOf, modeChannels, shouldAutoFinalize } from "../src/elo/flow.ts";
import type { GuildSettings } from "../src/db/settings.ts";
import { K_FACTOR, K_PLACEMENT, RANKED_MODES, balancedTeams, isRated, expectedScore, levelFor, matchRange, ratingDeltas } from "../src/elo/rating.ts";
import { buildLeaderboardMessage, buildLobbyCard, buildMatchCard, buildPenaltyMessage, buildRankedPanel, buildRushQueueMessage, buildScrimPanel } from "../src/elo/view.ts";
import { setLevel } from "../src/logger.ts";

const GUILD = "1000";

describe("elo matematiği (saf)", () => {
  it("beklenti, K faktörü ve takım ortalamasına göre değişim", () => {
    assert.equal(expectedScore(1000, 1000), 0.5);
    assert.ok(expectedScore(1200, 1000) > 0.75);
    const red = [{ playerId: 1, rating: 1000, matches: 20 }, { playerId: 2, rating: 1000, matches: 20 }];
    const blue = [{ playerId: 3, rating: 1000, matches: 0 }, { playerId: 4, rating: 1000, matches: 20 }];
    const d = ratingDeltas(red, blue, "red");
    assert.equal(d.get(1), K_FACTOR / 2, "eşit takımlar: kazanan +16");
    assert.equal(d.get(3), -K_PLACEMENT / 2, "yerleşme K'sı: kaybeden −24");
    assert.equal(d.get(4), -K_FACTOR / 2);
    // Güçlü rakibi yenmek daha çok kazandırır.
    const strong = ratingDeltas([{ playerId: 1, rating: 900, matches: 20 }], [{ playerId: 2, rating: 1200, matches: 20 }], "red");
    assert.ok(strong.get(1)! > 25 && strong.get(2)! < -25);
    assert.equal(ratingDeltas([{ playerId: 1, rating: 2000, matches: 20 }], [{ playerId: 2, rating: 1000, matches: 20 }], "red").get(1), 1, "en az ±1");
  });
  it("seviye eşikleri ve eşleşme aralığı", () => {
    assert.equal(levelFor(1000), 4);
    assert.equal(levelFor(700), 1);
    assert.equal(levelFor(1600), 10);
    assert.equal(matchRange(0), 150);
    assert.equal(matchRange(3.5), 450);
    assert.equal(matchRange(60), 1000);
  });
  it("dengeli takım: her takımda 1 kaleci, ELO toplamları en yakın", () => {
    const players = [
      { playerId: 1, rating: 1200, matches: 5, position: "gk" as const }, { playerId: 2, rating: 800, matches: 5, position: "gk" as const },
      { playerId: 3, rating: 1300, matches: 5, position: "fw" as const }, { playerId: 4, rating: 1100, matches: 5, position: "fw" as const },
      { playerId: 5, rating: 1000, matches: 5, position: "fw" as const }, { playerId: 6, rating: 900, matches: 5, position: "fw" as const },
      { playerId: 7, rating: 1000, matches: 5, position: "fw" as const }, { playerId: 8, rating: 700, matches: 5, position: "fw" as const },
    ];
    const t = balancedTeams(players);
    assert.equal(t.red.length, 4);
    assert.equal(t.blue.length, 4);
    const gk = (ids: number[]) => ids.filter((id) => players.find((p) => p.playerId === id)!.position === "gk").length;
    assert.equal(gk(t.red), 1);
    assert.equal(gk(t.blue), 1);
    const sum = (ids: number[]) => ids.reduce((s, id) => s + players.find((p) => p.playerId === id)!.rating, 0);
    assert.equal(Math.abs(sum(t.red) - sum(t.blue)), 0, "toplam 8000 → 4000/4000 mümkün");
    assert.throws(() => balancedTeams(players.slice(0, 7)));
  });
});

describe("elo deposu", () => {
  let dir: string;
  let db: Database;
  const ids: number[] = [];
  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-elo-test-"));
    db = openDatabase(dir);
    for (let i = 0; i < 12; i++) {
      const p = insertPending(db, { guildId: GUILD, discordUserId: `u${i}`, gameName: `P${i}`, gameId: `#id${i}`, avatarPath: "x" });
      approve(db, p.id, "s");
      ids.push(p.id);
    }
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM elo_match_players; DELETE FROM elo_matches; DELETE FROM elo_queue; DELETE FROM elo_party_members; DELETE FROM elo_parties; DELETE FROM elo_penalties; DELETE FROM elo_ratings;");
  });

  const rushMatch = () =>
    createEloMatch(db, {
      mode: "rush",
      red: [{ playerId: ids[0]!, position: "gk" }, { playerId: ids[1]!, position: "fw" }, { playerId: ids[2]!, position: "fw" }, { playerId: ids[3]!, position: "fw" }],
      blue: [{ playerId: ids[4]!, position: "gk" }, { playerId: ids[5]!, position: "fw" }, { playerId: ids[6]!, position: "fw" }, { playerId: ids[7]!, position: "fw" }],
      hostPlayerId: ids[0]!,
    });

  it("kuyruk: mevki sıradan çıkmadan değişmez, çıkış, hareketsiz düşme", () => {
    joinRushQueue(db, ids[0]!, "gk");
    assert.throws(() => joinRushQueue(db, ids[0]!, "fw"), (e: unknown) => e instanceof EloError && e.code === "in_queue", "kaleci hücuma geçemez");
    assert.deepEqual(joinRushQueue(db, ids[0]!, "gk").bumped, null, "aynı mevkiye tekrar basmak sorun değil");
    assert.deepEqual(listQueue(db, "rush").map((q) => [q.playerId, q.position]), [[ids[0], "gk"]]);
    assert.equal(leaveQueue(db, ids[0]!), true);
    joinRushQueue(db, ids[0]!, "fw");
    assert.deepEqual(listQueue(db, "rush").map((q) => [q.playerId, q.position]), [[ids[0], "fw"]], "çıkınca mevki değişebilir");
    assert.equal(leaveQueue(db, ids[0]!), true);
    assert.equal(leaveQueue(db, ids[0]!), false);
    joinRushQueue(db, ids[1]!, "gk", new Date("2026-01-01T00:00:00Z"));
    joinRushQueue(db, ids[2]!, "fw");
    assert.deepEqual(expireIdleQueue(db, new Date("2026-06-01T00:00:00Z")), [ids[1]]);
    assert.equal(listQueue(db, "rush").length, 1);
  });

  it("kuyruk: en fazla 8 kişi / 2 kaleci; doluyken gelen kaleci en son giren hücumu çıkarır", () => {
    const t = (min: number) => new Date(Date.UTC(2026, 0, 1, 0, min));
    joinRushQueue(db, ids[0]!, "gk", t(0));
    for (let i = 1; i <= 7; i++) joinRushQueue(db, ids[i]!, "fw", t(i));
    assert.equal(listQueue(db, "rush").length, 8);
    assert.throws(() => joinRushQueue(db, ids[8]!, "fw", t(8)), (e: unknown) => e instanceof EloError && e.code === "full", "sıra dolu: hücum giremez");
    const r = joinRushQueue(db, ids[8]!, "gk", t(9));
    assert.equal(r.bumped, ids[7], "en son giren hücum çıkar");
    assert.equal(r.queue.length, 8);
    assert.deepEqual(r.queue.filter((q) => q.position === "gk").map((q) => q.playerId), [ids[0], ids[8]]);
    assert.throws(() => joinRushQueue(db, ids[9]!, "gk", t(10)), (e: unknown) => e instanceof EloError && e.code === "full", "kaleci yeri dolu");
  });

  it("oda şifresi: 3 haneli, açık maçlar arasında tekil", () => {
    const m1 = rushMatch();
    assert.match(m1.roomPassword ?? "", /^[1-9]\d{2}$/);
    // İlk iki deneme açık maçın şifresini üretir; üçüncüsü farklı bir şifre.
    const taken = Number(m1.roomPassword) - 100;
    const seq = [taken, taken, taken === 450 ? 451 : 450];
    let k = 0;
    const pw = pickRoomPassword(db, () => (seq[k++] ?? 0) / 900);
    assert.notEqual(pw, m1.roomPassword, "açık maçın şifresi tekrar verilmez");
    assert.equal(k, 3);
  });

  it("maç: kuyruktan çıkar, açık maç engeller; bildirim + onay + kesinleşme puanları yazar; günlük sayaç ve son maçlar", () => {
    joinRushQueue(db, ids[0]!, "gk");
    const m = rushMatch();
    assert.equal(listQueue(db, "rush").length, 0, "maça girenler kuyruktan düşer");
    assert.equal(openMatchOf(db, ids[0]!)?.id, m.id);
    assert.throws(() => joinRushQueue(db, ids[0]!, "gk"), (e: unknown) => e instanceof EloError && e.code === "in_match");
    assert.throws(() => reportEloMatch(db, m.id, ids[0]!, 2, 2, "ss.png"), (e: unknown) => e instanceof EloError && e.code === "invalid");
    assert.equal(reportEloMatch(db, m.id, ids[0]!, 3, 1, "ss.png"), true);
    const reported = findEloMatch(db, m.id)!;
    assert.equal(reported.status, "reported");
    assert.equal(shouldAutoFinalize(reported, matchPlayers(db, m.id), new Date()), false, "rakip onayı yok, süre dolmadı");
    assert.equal(voteEloMatch(db, m.id, ids[4]!, "confirm"), true);
    assert.equal(voteEloMatch(db, ids[9]!, ids[9]!, "confirm"), false, "maçın oyuncusu değil");
    assert.equal(shouldAutoFinalize(reported, matchPlayers(db, m.id), new Date()), false, "1 rakip onayı yetmez");
    voteEloMatch(db, m.id, ids[5]!, "confirm");
    assert.equal(shouldAutoFinalize(reported, matchPlayers(db, m.id), new Date()), true, "2 rakip onayı");
    voteEloMatch(db, m.id, ids[6]!, "dispute");
    assert.equal(shouldAutoFinalize(reported, matchPlayers(db, m.id), new Date(Date.now() + 3_600_000)), false, "itiraz varsa süre dolsa da otomatik kesinleşmez");
    const r = finalizeEloMatch(db, m.id, "staff", "red")!;
    assert.equal(r.match.status, "final");
    assert.equal(r.match.winner, "red");
    assert.equal(getRating(db, ids[0]!, "rush").rating, 1024, "yerleşme K=48: +24");
    assert.equal(getRating(db, ids[4]!, "rush").rating, 976);
    assert.deepEqual([getRating(db, ids[0]!, "rush").wins, getRating(db, ids[0]!, "rush").streak, getRating(db, ids[4]!, "rush").losses, getRating(db, ids[4]!, "rush").streak], [1, 1, 1, -1]);
    assert.equal(finalizeEloMatch(db, m.id, "staff", "red"), null, "ikinci kesinleştirme");
    assert.equal(matchesToday(db, ids[0]!, "elo"), 1);
    assert.equal(matchesToday(db, ids[0]!, "ranked"), 0, "günlük sayaç sistem başına");
    assert.equal(recentMatchesOf(db, ids[0]!, "elo")[0]!.delta, 24);
    assert.equal(recentMatchesOf(db, ids[0]!, "ranked").length, 0);
    assert.equal(rankOf(db, ids[0]!, "rush"), 1);
    assert.equal(rankOf(db, ids[9]!, "rush"), null);
    assert.equal(leaderboard(db, "rush", 3).length, 3);
    // İptal: puan yok.
    const m2 = rushMatch();
    assert.equal(cancelEloMatch(db, m2.id, "staff"), true);
    assert.equal(getRating(db, ids[0]!, "rush").matches, 1);
    assert.equal(matchesToday(db, ids[0]!, "elo"), 1, "iptal sayılmaz");
  });

  it("ELO cezası: ortak puan düşer, yasak yalnızca ELO kuyruğunu kapatır (Ranked lobisi etkilenmez)", () => {
    joinRushQueue(db, ids[0]!, "gk");
    const pen = addPenalty(db, { playerId: ids[0]!, system: "elo", points: -50, banHours: 24, reason: "odadan çıktı", issuedBy: "staff" });
    assert.equal(pen.mode, "rush");
    assert.equal(getRating(db, ids[0]!, "rush").rating, 950);
    assert.equal(listQueue(db, "rush").length, 0);
    assert.ok(pen.banUntil && banUntil(db, ids[0]!, "elo") === pen.banUntil);
    assert.equal(banUntil(db, ids[0]!, "ranked"), null, "Ranked yasağı yok");
    assert.throws(() => joinRushQueue(db, ids[0]!, "gk"), (e: unknown) => e instanceof EloError && e.code === "banned");
    const party = createParty(db, "r1v1", 1, ids[0]!, []);
    assert.equal(party.status, "open", "ELO yasağı Ranked lobisini engellemez");
  });

  it("Ranked cezası: ortak puandan düşer, yasak lobiyi kapatır ve yeni lobiyi engeller; ELO kuyruğu etkilenmez", () => {
    const party = createParty(db, "r2v2", 2, ids[0]!, [ids[1]!]);
    const pen = addPenalty(db, { playerId: ids[0]!, system: "ranked", mode: "r2v2", points: -30, banHours: 48, reason: "sabote", issuedBy: "staff" });
    assert.equal(getRating(db, ids[0]!, "r2v2").rating, 970);
    assert.equal(getRating(db, ids[0]!, "rush").rating, 970, "puan ortak");
    assert.equal(findParty(db, party.id)!.status, "closed", "yasaklı oyuncunun lobisi dağılır");
    assert.ok(pen.banUntil && banUntil(db, ids[0]!, "ranked") === pen.banUntil);
    assert.equal(banUntil(db, ids[0]!, "elo"), null);
    assert.throws(() => createParty(db, "r1v1", 1, ids[0]!, []), (e: unknown) => e instanceof EloError && e.code === "banned");
    assert.throws(() => createParty(db, "r2v2", 2, ids[2]!, [ids[0]!]), (e: unknown) => e instanceof EloError && e.code === "banned", "davetli yasaklı");
    joinRushQueue(db, ids[0]!, "fw");
    assert.equal(listQueue(db, "rush").length, 1, "Ranked yasağı ELO kuyruğunu engellemez");
    assert.throws(() => addPenalty(db, { playerId: ids[0]!, system: "ranked", mode: "rush", points: 0, banHours: 0, reason: "x", issuedBy: "s" }), (e: unknown) => e instanceof EloError && e.code === "invalid");
  });

  it("ranked lobi: davet, kabul, hazır, eşleşme arama, tek lobi kuralı, kapatma; 1v1 lobisi davetsiz", () => {
    assert.throws(() => createParty(db, "r2v2", 2, ids[0]!, []), (e: unknown) => e instanceof EloError && e.code === "invalid");
    const party = createParty(db, "r2v2", 2, ids[0]!, [ids[1]!]);
    assert.equal(party.status, "open");
    assert.equal(partyReady(db, party.id), false);
    assert.throws(() => startSearching(db, party.id), (e: unknown) => e instanceof EloError && e.code === "invalid");
    assert.throws(() => createParty(db, "r2v2", 2, ids[2]!, [ids[1]!]), (e: unknown) => e instanceof EloError && e.code === "in_party", "davetli zaten bir lobide");
    assert.equal(activePartyOf(db, ids[1]!)?.id, party.id);
    assert.equal(acceptParty(db, party.id, ids[1]!), true);
    assert.equal(acceptParty(db, party.id, ids[1]!), false);
    assert.equal(partyReady(db, party.id), true);
    startSearching(db, party.id);
    assert.equal(findParty(db, party.id)!.status, "searching");
    assert.equal(listQueue(db, "r2v2").length, 2);
    assert.throws(() => joinRushQueue(db, ids[0]!, "gk"), (e: unknown) => e instanceof EloError && e.code === "in_queue");
    assert.equal(stopSearching(db, party.id), true);
    assert.equal(listQueue(db, "r2v2").length, 0);
    startSearching(db, party.id);
    assert.equal(searchingParties(db, "r2v2").length, 1);
    assert.equal(closeParty(db, party.id), true);
    assert.equal(findParty(db, party.id)!.status, "closed");
    assert.equal(listQueue(db, "r2v2").length, 0);
    assert.equal(activePartyOf(db, ids[0]!), null);
    const solo = createParty(db, "r1v1", 1, ids[3]!, []);
    assert.equal(partyReady(db, solo.id), true);
  });

  it("ranked maç: iki lobi eşleşince kuyruktan çıkar, kesinleşince lobiler kapanır; puan ELO ile ortak", () => {
    const a = createParty(db, "r1v1", 1, ids[0]!, []);
    const b = createParty(db, "r1v1", 1, ids[1]!, []);
    startSearching(db, a.id);
    startSearching(db, b.id);
    const m = createEloMatch(db, { mode: "r1v1", red: [{ playerId: ids[0]!, position: null }], blue: [{ playerId: ids[1]!, position: null }], hostPlayerId: ids[0]!, redPartyId: a.id, bluePartyId: b.id });
    assert.equal(findParty(db, a.id)!.status, "matched");
    assert.equal(listQueue(db, "r1v1").length, 0);
    reportEloMatch(db, m.id, ids[1]!, 1, 3, "ss.png");
    const r = finalizeEloMatch(db, m.id, "auto")!;
    assert.equal(r.match.winner, "blue");
    assert.equal(getRating(db, ids[1]!, "r1v1").rating, 1024);
    assert.equal(getRating(db, ids[1]!, "rush").rating, 1024, "ELO puanı da aynı (ortak)");
    assert.equal(findParty(db, a.id)!.status, "closed");
    assert.equal(activePartyOf(db, ids[0]!), null);
    // Puan ortak: sıfırlama hangi sistemden yapılırsa yapılsın herkesi 1000'e döndürür.
    assert.equal(resetEloSeason(db, "elo", "test", "staff"), 2);
    assert.equal(getRating(db, ids[1]!, "r1v1").rating, 1000);
    assert.equal(resetEloSeason(db, "ranked", "test", "staff"), 0);
  });

  it("Hazırlık Maçı (4v4): puansız; kesinleşir, lobiler kapanır, puan ve maç sayısı değişmez, /rank son maçlarına girmez", () => {
    const four = ids.slice(0, 4);
    const other = ids.slice(4, 8);
    const before = getRating(db, four[0]!).rating;
    const m = createEloMatch(db, { mode: "r4v4", red: four.map((id) => ({ playerId: id, position: null })), blue: other.map((id) => ({ playerId: id, position: null })), hostPlayerId: four[0]! });
    reportEloMatch(db, m.id, four[0]!, 3, 1, "ss.png");
    const r = finalizeEloMatch(db, m.id, "auto")!;
    assert.equal(r.match.status, "final");
    assert.equal(r.match.winner, "red");
    assert.equal(r.deltas.size, 0);
    assert.equal(getRating(db, four[0]!).rating, before, "puan değişmez");
    assert.equal(getRating(db, four[0]!).matches, 0, "puanlı maç sayılmaz");
    assert.ok(matchPlayers(db, m.id).every((p) => p.ratingAfter === p.ratingBefore));
    assert.equal(recentMatchesOf(db, four[0]!, "ranked").length, 0);
    assert.equal(openMatchOf(db, four[0]!), null);
  });

  it("Hazırlık Maçı kendi kanalından yürür; Ranked panelinde 4v4 yok", () => {
    const s = { rankedChannelId: "lobi", rankedMatchChannelId: "rmac", rankedResultsChannelId: "rsonuc", scrimChannelId: "hazirlik" } as unknown as GuildSettings;
    assert.deepEqual(modeChannels(s, "r4v4"), { match: "hazirlik", results: "hazirlik", label: "Hazırlık maçı" });
    assert.equal(modeChannels(s, "r2v2").match, "rmac");
    assert.equal(lobbyChannelOf(s, "r4v4"), "hazirlik");
    assert.equal(lobbyChannelOf(s, "r3v3"), "lobi");
    const ranked = buildRankedPanel().components[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id);
    assert.ok(!ranked.some((id) => id.includes("r4v4")));
    const scrim = buildScrimPanel().components[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id);
    assert.ok(scrim.every((id) => id.includes("r4v4")));
    assert.equal(isRated("r4v4"), false);
    assert.ok(RANKED_MODES.every(isRated));
  });

  it("kartlar Discord sınırlarına sığar", () => {
    const q = buildRushQueueMessage([{ playerId: 1, discordUserId: "u", gameName: "Paz", rating: 1000, position: "gk" }]);
    assert.equal(q.components[0]!.toJSON().components.length, 3);
    const m = rushMatch();
    const lite = (id: number, team: "red" | "blue") => ({ playerId: id, discordUserId: `u${id}`, gameName: `P${id}`, rating: 1000, position: team === "red" ? ("gk" as const) : ("fw" as const) });
    const card = buildMatchCard({ match: m, red: [ids[0]!, ids[1]!].map((id) => lite(id, "red")), blue: [ids[4]!, ids[5]!].map((id) => lite(id, "blue")), host: lite(ids[0]!, "red") });
    const desc = card.embeds[0]!.toJSON().description ?? "";
    assert.ok(desc.includes(`**TYL #${m.id}** adıyla, şifre **${m.roomPassword}**`), "numaralı oda + maça özel şifre");
    assert.match(desc, /7 dk tek yarı/);
    const r2 = createEloMatch(db, { mode: "r2v2", red: [{ playerId: ids[8]!, position: null }], blue: [{ playerId: ids[9]!, position: null }], hostPlayerId: ids[8]!, redPartyId: null, bluePartyId: null });
    assert.match(buildMatchCard({ match: r2, red: [], blue: [], host: null }).embeds[0]!.toJSON().description ?? "", /2 yarı × 4 dk/, "Ranked 2v2 süresi");
    cancelEloMatch(db, r2.id, "s");
    // Liderlik: puan ortak, iki sistemde tek liste.
    const lb = buildLeaderboardMessage("elo", leaderboard(db, "rush", 10));
    assert.equal(lb.embeds[0]!.toJSON().fields, undefined);
    assert.match(lb.embeds[0]!.toJSON().title ?? "", /ELO Liderlik/);
    const rlb = buildLeaderboardMessage("ranked", []);
    assert.match(rlb.embeds[0]!.toJSON().title ?? "", /Ranked Liderlik/);
    const party = createParty(db, "r3v3", 3, ids[8]!, [ids[9]!, ids[10]!]);
    const lobby = buildLobbyCard({ party, members: [ids[8]!, ids[9]!, ids[10]!].map((id, i) => ({ partyId: party.id, playerId: id, accepted: i === 0, discordUserId: `u${id}`, gameName: `P${id}`, rating: 1000 })) });
    assert.match(lobby.embeds[0]!.toJSON().description ?? "", /kabulü bekleniyor/);
    assert.equal((lobby.components[0]!.toJSON().components[1] as { disabled?: boolean }).disabled, true, "hazır değilken Eşleşme Ara pasif");
    // Ceza kartı: verilen puan ceza SONRASI; kart "önce → sonra" yazar (1000 → 950).
    const pen = buildPenaltyMessage("elo", "rush", { playerId: 1, discordUserId: "u", gameName: "Paz", rating: 950 }, -50, null, "odadan çıktı", "staff");
    assert.match(pen.embeds[0]!.toJSON().description ?? "", /ELO: 1000 → 950/);
    const rpen = buildPenaltyMessage("ranked", "r2v2", { playerId: 1, discordUserId: "u", gameName: "Paz", rating: 970 }, -30, null, "sabote", "staff");
    assert.match(rpen.embeds[0]!.toJSON().description ?? "", /Ranked 2v2: 1000 → 970/);
    assert.match(rpen.embeds[0]!.toJSON().footer?.text ?? "", /Ranked/);
  });
});

it("errorReason: Discord hata kodu ve açıklaması uyarıya yazılır", async () => {
  const { errorReason } = await import("../src/elo/flow.ts");
  const { DiscordAPIError } = await import("discord.js");
  const err = new DiscordAPIError({ code: 50013, message: "Missing Permissions" }, 50013, 403, "POST", "/channels/1/messages", {});
  assert.equal(errorReason(err), "Discord 50013: Missing Permissions");
  assert.equal(errorReason(new Error("getaddrinfo ENOTFOUND discord.com")), "getaddrinfo ENOTFOUND discord.com");
});

it("buildLeavePartyRow: görünmeyen lobiden ayrılma butonu lobi kartındakiyle aynı customId'yi taşır", async () => {
  const { buildLeavePartyRow, ELO_IDS } = await import("../src/elo/view.ts");
  const json = buildLeavePartyRow(5).toJSON() as { components: { custom_id: string }[] };
  assert.equal(json.components[0]!.custom_id, ELO_IDS.leaveParty(5));
});

it("closeMatchThread: Ranked maç konusu arşivlenip kısa süre sonra silinir, ELO konusu yalnızca arşivlenir", async (t) => {
  const { closeMatchThread, RANKED_THREAD_DELETE_MS } = await import("../src/elo/flow.ts");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = () => {
    const calls: string[] = [];
    const thread = { setArchived: async () => void calls.push("archive"), delete: async () => void calls.push("delete") };
    return { calls, thread: thread as unknown as import("discord.js").ThreadChannel };
  };
  const ranked = fake();
  await closeMatchThread(ranked.thread, { id: 1, mode: "r2v2" } as never);
  assert.deepEqual(ranked.calls, ["archive"]);
  t.mock.timers.tick(RANKED_THREAD_DELETE_MS);
  await Promise.resolve();
  assert.deepEqual(ranked.calls, ["archive", "delete"]);
  const elo = fake();
  await closeMatchThread(elo.thread, { id: 2, mode: "rush" } as never);
  t.mock.timers.tick(RANKED_THREAD_DELETE_MS);
  await Promise.resolve();
  assert.deepEqual(elo.calls, ["archive"]);
});
