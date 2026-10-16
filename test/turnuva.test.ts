import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { findById, insertApproved } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import {
  TurnuvaError,
  addEntry,
  cancelTournament,
  correctResult,
  correctableMatches,
  createTournament,
  decideMatch,
  entryCount,
  findTournament,
  listTMatches,
  findEntryByIdentity,
  removeEntry,
  replaceEntry,
  reportScore,
  setRegistrationOpen,
  resetDraw,
  setMatchThread,
  startTournament,
  type TMatch,
} from "../src/db/turnuva.ts";
import { componentHandlers } from "../src/discord/components/index.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage } from "../src/gorsel/kupa.ts";
import { bracketSides, renderTournamentBracket, renderTournamentFixture, type BracketMatch } from "../src/gorsel/turnuva.ts";
import { removalProblems, removeRegistration } from "../src/kayit/remove.ts";
import { setLevel } from "../src/logger.ts";
import { loadPlayerProfile } from "../src/profil/data.ts";
import { renderPlayerProfileImage } from "../src/profil/image.ts";
import { buildPlayerProfileEmbeds } from "../src/profil/view.ts";
import { bracketSize, drawFirstRound, nextRoundSlots, placementOf, placementText, roundCount, roundLabel, scoreProblem } from "../src/turnuva/bracket.ts";
import { tournamentHistory } from "../src/turnuva/history.ts";
import { TV_IDS, buildApplyModal, buildCard, buildManager, buildMatchButtons, buildReportCard, buildSetupModal, buildSwapModal, scoreText } from "../src/turnuva/view.ts";

const G = "1000";
/** Sabit sıralı "rastgele": kura testleri tekrarlanabilir olsun. */
const seq = () => {
  let i = 0;
  return () => ((i++ * 0.37) % 1);
};

describe("1v1 turnuva: eleme mantığı (saf)", () => {
  it("ağaç boyu ve tur sayısı", () => {
    assert.deepEqual([2, 3, 4, 5, 8, 9, 16, 33].map(bracketSize), [2, 4, 4, 8, 8, 16, 16, 64]);
    assert.deepEqual([2, 3, 4, 5, 8, 9].map(roundCount), [1, 2, 2, 3, 3, 4]);
  });

  it("tur adları oyuncu sayısına göre", () => {
    assert.deepEqual([1, 2, 3, 4].map((r) => roundLabel(r, 4)), ["Son 16", "Çeyrek Final", "Yarı Final", "Final"]);
    assert.equal(roundLabel(1, 1), "Final");
    assert.equal(roundLabel(1, 8), "1. Tur"); // 256 oyuncu
  });

  for (const n of [2, 3, 5, 6, 7, 8, 13, 17, 31, 57, 64]) {
    it(`${n} oyuncu: herkes tam bir kez, tek sayıda yalnızca 1 bay (sonda), her tur en fazla 1 bay, tur sayısı tutar`, () => {
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      const slots = drawFirstRound(ids, seq());
      assert.equal(slots.length, Math.ceil(n / 2));
      const seen = slots.flatMap((s) => (s.p2 === null ? [s.p1] : [s.p1, s.p2]));
      assert.deepEqual([...seen].sort((a, b) => a - b), ids);
      assert.equal(slots.filter((s) => s.p2 === null).length, n % 2);
      if (n % 2 === 1) assert.equal(slots.at(-1)!.p2, null);
      assert.deepEqual(slots.map((s) => s.slot), slots.map((_, i) => i + 1));
      // turları p1 kazanacak şekilde sonuna kadar oynat
      const byes = new Set(slots.filter((s) => s.p2 === null).map((s) => s.p1));
      let round = slots;
      let rounds = 1;
      while (round.length > 1) {
        round = nextRoundSlots(round.map((s) => s.p1), byes);
        const b = round.filter((s) => s.p2 === null);
        assert.ok(b.length <= 1);
        for (const x of b) {
          assert.ok(!byes.has(x.p1), "aynı oyuncu iki kez bay geçmez");
          byes.add(x.p1);
        }
        rounds++;
      }
      assert.equal(round[0]!.p2 === null, n === 1);
      assert.equal(rounds, roundCount(n));
    });
  }

  it("57 oyuncu: 56'sı oynar, 1 bay; turlar 29 → 15 → 8 → 4 → 2 → 1 eşleşme", () => {
    const slots = drawFirstRound(Array.from({ length: 57 }, (_, i) => i + 1), seq());
    assert.equal(slots.filter((s) => s.p2 !== null).length, 28);
    const sizes = [slots.length];
    const byes = new Set(slots.filter((s) => s.p2 === null).map((s) => s.p1));
    let round = slots;
    while (round.length > 1) {
      round = nextRoundSlots(round.map((s) => s.p1), byes);
      for (const x of round) if (x.p2 === null) byes.add(x.p1);
      sizes.push(round.length);
    }
    assert.deepEqual(sizes, [29, 15, 8, 4, 2, 1]);
    assert.equal(byes.size, 3);
  });

  it("tek oyuncu ve tekrar eden oyuncu reddedilir", () => {
    assert.throws(() => drawFirstRound([1]));
    assert.throws(() => drawFirstRound([1, 1, 2]));
  });

  it("sonraki tur ağaçtan", () => {
    assert.deepEqual(nextRoundSlots([5, 6, 7, 8]), [
      { slot: 1, p1: 5, p2: 6 },
      { slot: 2, p1: 7, p2: 8 },
    ]);

    // tek sayı: daha önce bay geçmemiş en sondaki bay, sona yazılır
    assert.deepEqual(nextRoundSlots([5, 6, 7], new Set([7])), [
      { slot: 1, p1: 5, p2: 7 },
      { slot: 2, p1: 6, p2: null },
    ]);
  });

  it("skor: beraberlik yok, sayı olmalı", () => {
    assert.match(scoreProblem(2, 2)!, /altın gol/);
    assert.ok(scoreProblem(null, 1));
    assert.equal(scoreProblem(3, 1), null);
  });

  it("derece: şampiyon, finalist, 3.-4., elendiği tur", () => {
    const base = { finished: true, started: true, isChampion: false, reachedRound: 1, totalRounds: 4 };
    assert.equal(placementText(placementOf({ ...base, isChampion: true, lostRound: null }), 4), "🏆 Şampiyon");
    assert.equal(placementText(placementOf({ ...base, lostRound: 4 }), 4), "🥈 2. (Finalist)");
    assert.equal(placementText(placementOf({ ...base, lostRound: 3 }), 4), "🥉 3.-4. (Yarı Final)");
    assert.equal(placementText(placementOf({ ...base, lostRound: 2 }), 4), "Elendi · Çeyrek Final");
    assert.equal(placementText(placementOf({ ...base, finished: false, lostRound: null, reachedRound: 2 }), 4), "Devam ediyor · Çeyrek Final");
    assert.equal(placementText(placementOf({ ...base, started: false, lostRound: null }), 4), "Başvurdu · kura bekleniyor");
  });
});

describe("1v1 turnuva: veritabanı akışı", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const players: number[] = [];
  const channels = { applyChannelId: "ca", fixtureChannelId: "cf", matchChannelId: "cm" };

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-tv-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, G, 1).id;
    for (let i = 0; i < 6; i++) players.push(insertApproved(db, { guildId: G, discordUserId: `u${i}`, gameName: `Oyuncu${i}`, gameId: `#id${i}`, position: null, addedBy: `u${i}` }).id);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => db.exec("DELETE FROM tournament_rounds; DELETE FROM tournament_matches; DELETE FROM tournament_entries; DELETE FROM tournaments;"));

  const make = (n: number) => {
    const t = createTournament(db, { guildId: G, seasonId, name: "  TYL   1v1 Kupası ", createdBy: "admin", ...channels });
    for (const p of players.slice(0, n)) addEntry(db, t.id, p);
    return t;
  };
  /** Maçı p1 kazanacak şekilde: p1 bildirir, p2 onaylar. */
  const playOut = (m: TMatch) => {
    reportScore(db, m.id, m.p1, 3, 1);
    return decideMatch(db, m.id, "rakip", { kind: "confirm" });
  };

  it("oluşturma: ad sadeleşir; başvuru aynı oyuncudan iki kez alınmaz, kapalıyken alınmaz, geri çekilir", () => {
    const t = make(2);
    assert.equal(t.name, "TYL 1v1 Kupası");
    assert.equal(t.status, "open");
    assert.throws(() => addEntry(db, t.id, players[0]!), TurnuvaError);
    assert.equal(removeEntry(db, t.id, players[1]!), true);
    assert.equal(entryCount(db, t.id), 1);
    assert.equal(setRegistrationOpen(db, t.id, false), true);
    assert.equal(setRegistrationOpen(db, t.id, false), false);
    assert.throws(() => addEntry(db, t.id, players[1]!), /kapalı/);
    assert.throws(() => removeEntry(db, t.id, players[0]!), /kapandı/);
  });

  it("kura: başvurular açıkken ya da 2'den az oyuncuyla çekilmez", () => {
    const t = make(1);
    assert.throws(() => startTournament(db, t.id), /başvuruları kapat/);
    setRegistrationOpen(db, t.id, false);
    assert.throws(() => startTournament(db, t.id), /en az 2/);
  });

  it("5 oyuncu: 2 maç + 1 bay, 2. turda yine tek bay (başka oyuncu), final bitince şampiyon; dereceler profilde", () => {
    const t = make(5);
    setRegistrationOpen(db, t.id, false);
    const started = startTournament(db, t.id, seq());
    assert.equal(started.status, "running");
    assert.equal(started.totalRounds, 3);
    assert.throws(() => startTournament(db, t.id), /zaten/);
    const r1 = listTMatches(db, t.id, 1);
    assert.equal(r1.length, 3);
    const bye1 = r1[2]!;
    assert.deepEqual([bye1.p2, bye1.status], [null, "done"]);
    const [real, other] = [r1[0]!, r1[1]!];
    assert.ok(real.p2 !== null && other.p2 !== null);
    assert.equal(real.status, "open");

    // yetkisiz bildirim / beraberlik / onaysız kesinleştirme
    const outsider = players.find((p) => p !== real.p1 && p !== real.p2)!;
    assert.throws(() => reportScore(db, real.id, outsider, 2, 1), /oynamıyorsun/);
    assert.throws(() => reportScore(db, real.id, real.p1, 2, 2), /berabere/);
    assert.throws(() => decideMatch(db, real.id, "x", { kind: "confirm" }), /Onaylanacak skor yok/);

    // rakip itiraz edip kendi skorunu girer: son bildirim geçerli
    reportScore(db, real.id, real.p1, 3, 1);
    const re = reportScore(db, real.id, real.p2!, 4, 2);
    assert.equal(re.reportedBy, real.p2);
    assert.deepEqual([re.p1Score, re.p2Score], [2, 4]);
    const d1 = decideMatch(db, real.id, "u-staff", { kind: "confirm" });
    assert.equal(d1.match.winner, real.p2);
    assert.equal(d1.newRound, null);
    assert.equal(playOut(other).newRound, 2);
    assert.equal(findTournament(db, t.id)!.currentRound, 2);
    assert.throws(() => reportScore(db, real.id, real.p1, 5, 0), /turu kapandı/);

    // 2. tur: 3 oyuncu → 1 maç + 1 bay; 1. turda bay geçen yine bay geçmez
    const r2 = listTMatches(db, t.id, 2);
    assert.equal(r2.length, 2);
    const [semi, bye2] = [r2[0]!, r2[1]!];
    assert.deepEqual([bye2.p1, bye2.p2, bye2.status], [other.p1, null, "done"]);
    assert.deepEqual([semi.p1, semi.p2, semi.status], [real.p2, bye1.p1, "open"]);
    assert.throws(() => decideMatch(db, semi.id, "s", { kind: "forfeit", winner: -1 }), /galibi/);
    const d2 = decideMatch(db, semi.id, "s", { kind: "forfeit", winner: semi.p2! });
    assert.equal(d2.newRound, 3);
    assert.equal(d2.match.forfeit, true);
    assert.equal(scoreText(d2.match), "H");

    // final: yetkili skoru yazar
    const [fin] = listTMatches(db, t.id, 3);
    assert.deepEqual([fin!.p1, fin!.p2], [bye1.p1, other.p1]);
    assert.throws(() => decideMatch(db, fin!.id, "s", { kind: "score", p1Score: 1, p2Score: 1 }), /berabere/);
    const d3 = decideMatch(db, fin!.id, "s", { kind: "score", p1Score: 1, p2Score: 2 });
    assert.equal(d3.finished, true);
    const done = findTournament(db, t.id)!;
    assert.equal(done.status, "finished");
    assert.equal(done.championPlayerId, fin!.p2);
    assert.throws(() => reportScore(db, fin!.id, fin!.p1, 3, 0), /turu kapandı/);

    // profil kayıtları
    const place = (p: number) => tournamentHistory(db, p)[0]!.placement;
    assert.equal(place(fin!.p2!), "🏆 Şampiyon");
    assert.equal(place(fin!.p1), "🥈 2. (Finalist)");
    assert.equal(place(semi.p1), "🥉 3.-4. (Yarı Final)");
    assert.equal(place(real.p1), "Elendi · Çeyrek Final");
    const finalist = tournamentHistory(db, fin!.p1)[0]!;
    assert.ok(finalist.matches.some((x) => x.startsWith("Yarı Final") && x.includes("hükmen G")));
    const champ = tournamentHistory(db, fin!.p2!)[0]!;
    assert.equal(champ.lost, 0);
    assert.ok(champ.rows.some((r) => r.round === "Final" && r.score === "2 - 1" && r.result === "G"));
  });

  it("oyuncu değiştir: kura öncesi ID ya da isimle bulunur, yerine başkası girer; sayı aynı kalır; kurada olmaz", () => {
    const t = make(4);
    assert.deepEqual(findEntryByIdentity(db, t.id, "ID2").map((e) => e.playerId), [players[2]]);
    assert.deepEqual(findEntryByIdentity(db, t.id, "#id2").map((e) => e.playerId), [players[2]]);
    assert.deepEqual(findEntryByIdentity(db, t.id, " oyuncu1 ").map((e) => e.playerId), [players[1]]);
    assert.deepEqual(findEntryByIdentity(db, t.id, "Oyuncu5"), []); // başvurmamış
    setRegistrationOpen(db, t.id, false);
    replaceEntry(db, t.id, players[2]!, players[5]!);
    assert.equal(entryCount(db, t.id), 4);
    assert.deepEqual(findEntryByIdentity(db, t.id, "#id5").map((e) => e.playerId), [players[5]]);
    assert.deepEqual(findEntryByIdentity(db, t.id, "#id2"), []);
    assert.throws(() => replaceEntry(db, t.id, players[2]!, players[4]!), /başvurularında yok/);
    assert.throws(() => replaceEntry(db, t.id, players[0]!, players[1]!), /zaten/);
    startTournament(db, t.id, () => 0.5);
    assert.throws(() => replaceEntry(db, t.id, players[0]!, players[4]!), /Kurayı Sıfırla/);
    assert.equal(entryCount(db, t.id), 4);
  });

  it("sonuç düzeltme: yarı finalde yanlış galip → finalde doğru oyuncu, final sıfırlanır; final oynanınca/bitince düzeltilmez", () => {
    const t = make(4);
    setRegistrationOpen(db, t.id, false);
    startTournament(db, t.id, () => 0.5);
    const sf = listTMatches(db, t.id, 1);
    assert.equal(sf.length, 2);
    const wrong = decideMatch(db, sf[0]!.id, "admin", { kind: "forfeit", winner: sf[0]!.p1 }); // yanlışlıkla p1
    assert.equal(wrong.newRound, null);
    // bu turun kesin maçı da düzeltilebilir
    assert.deepEqual(correctableMatches(db, t.id).map((m) => m.id), [sf[0]!.id]);
    const r2 = decideMatch(db, sf[1]!.id, "admin", { kind: "score", p1Score: 3, p2Score: 1 });
    assert.equal(r2.newRound, 2);
    const final = listTMatches(db, t.id, 2)[0]!;
    assert.ok([final.p1, final.p2].includes(sf[0]!.p1));
    setMatchThread(db, final.id, "eski-konu");
    reportScore(db, final.id, final.p1, 2, 0);
    assert.deepEqual(new Set(correctableMatches(db, t.id).map((m) => m.id)), new Set([sf[0]!.id, sf[1]!.id]));

    const c = correctResult(db, sf[0]!.id, "admin", { kind: "forfeit", winner: sf[0]!.p2! });
    assert.equal(c.winnerChanged, true);
    assert.equal(c.oldNextThreadId, "eski-konu");
    assert.equal(c.match.winner, sf[0]!.p2);
    const fixed = listTMatches(db, t.id, 2)[0]!;
    assert.ok([fixed.p1, fixed.p2].includes(sf[0]!.p2!));
    assert.ok(![fixed.p1, fixed.p2].includes(sf[0]!.p1));
    assert.ok([fixed.p1, fixed.p2].includes(sf[1]!.p1)); // diğer yarı finalin galibi yerinde
    assert.equal(fixed.status, "open");
    assert.equal(fixed.p1Score, null);
    assert.equal(fixed.threadId, null);
    assert.equal(findTournament(db, t.id)!.currentRound, 2);

    // galip aynı kalırsa sonraki maç bozulmaz
    const same = correctResult(db, sf[1]!.id, "admin", { kind: "score", p1Score: 4, p2Score: 2 });
    assert.equal(same.winnerChanged, false);
    assert.equal(same.next, null);
    assert.throws(() => correctResult(db, sf[1]!.id, "admin", { kind: "score", p1Score: 2, p2Score: 2 }), /berabere/);

    // final oynanınca yarı final düzeltilemez; turnuva bitince hiçbir şey
    const done = decideMatch(db, fixed.id, "admin", { kind: "score", p1Score: 1, p2Score: 0 });
    assert.equal(done.finished, true);
    assert.throws(() => correctResult(db, sf[0]!.id, "admin", { kind: "forfeit", winner: sf[0]!.p1 }), /bitti/);
    assert.deepEqual(correctableMatches(db, t.id), []);
  });

  it("sonuç düzeltme: sonraki maç oynandıysa önceki tur düzeltilemez", () => {
    const t = make(4);
    setRegistrationOpen(db, t.id, false);
    startTournament(db, t.id, () => 0.5);
    const sf = listTMatches(db, t.id, 1);
    for (const m of sf) decideMatch(db, m.id, "admin", { kind: "forfeit", winner: m.p1 });
    assert.equal(findTournament(db, t.id)!.currentRound, 2);
    // final henüz oynanmadı → iki yarı final de düzeltilebilir
    assert.equal(correctableMatches(db, t.id).length, 2);
    assert.throws(() => correctResult(db, sf[0]!.id, "admin", { kind: "forfeit", winner: 99999 }), /oyuncusu/);
  });

  it("kura sıfırlama: 1. turda maçlar silinir, turnuva kapalıya döner, oyuncu çıkarılıp yeniden çekilir; kesin maç varsa olmaz", () => {
    const t = make(5);
    setRegistrationOpen(db, t.id, false);
    startTournament(db, t.id, seq());
    const [m1] = listTMatches(db, t.id, 1);
    setMatchThread(db, m1!.id, "th1");
    const left = resetDraw(db, t.id);
    assert.deepEqual(left.threadIds, ["th1"]);
    const back = findTournament(db, t.id)!;
    assert.deepEqual([back.status, back.totalRounds, back.currentRound], ["closed", 0, 0]);
    assert.equal(listTMatches(db, t.id).length, 0);
    assert.equal(entryCount(db, t.id), 5);
    assert.throws(() => resetDraw(db, t.id), /devam eden/);
    // kurası çekilmemiş turnuvadan kayıt silinebilir ve başvurudan çıkar
    assert.deepEqual(removalProblems(db, findById(db, players[4]!)!), []);
    assert.deepEqual(removeRegistration(db, players[4]!, "admin").tournamentIds, [t.id]);
    assert.equal(entryCount(db, t.id), 4);
    startTournament(db, t.id, seq());
    assert.equal(listTMatches(db, t.id, 1).filter((m) => m.p2 === null).length, 0);
    playOut(listTMatches(db, t.id, 1)[0]!);
    assert.throws(() => resetDraw(db, t.id), /kesinleşmiş/);
  });

  it("2 oyuncu: tek maç final; iptal yalnızca kura öncesi; iptal edilen profilde görünmez", () => {
    const t = make(2);
    setRegistrationOpen(db, t.id, false);
    startTournament(db, t.id);
    assert.equal(cancelTournament(db, t.id), false);
    const [m] = listTMatches(db, t.id, 1);
    assert.equal(playOut(m!).finished, true);

    const c = make(2);
    assert.equal(cancelTournament(db, c.id), true);
    assert.equal(tournamentHistory(db, players[0]!).length, 1);
  });

  it("profil: turnuva maçları Maçları tablosunda (istatistiksiz), derece Ödüller'de; ayrı bölüm yok", async () => {
    const t = make(2);
    setRegistrationOpen(db, t.id, false);
    startTournament(db, t.id, seq());
    const [m] = listTMatches(db, t.id, 1);
    reportScore(db, m!.id, m!.p1, 5, 1);
    decideMatch(db, m!.id, "rakip", { kind: "confirm" });
    const name = (id: number) => findById(db, id)!.gameName;

    const winner = loadPlayerProfile(db, m!.p1, null)!;
    const row = winner.recentMatches.find((x) => x.stage !== null)!;
    assert.match(row.stage!, /^1V1 Turnuvası · F$/);
    assert.deepEqual([row.homeName, row.homeScore, row.awayScore, row.awayName, row.result], [name(m!.p1), 5, 1, name(m!.p2!), "G"]);
    assert.deepEqual([row.goals, row.assists, row.cleanSheets], [0, 0, 0]);
    assert.equal(winner.honours.tournamentChampion, 1);

    const loser = loadPlayerProfile(db, m!.p2!, null)!;
    const lrow = loser.recentMatches.find((x) => x.stage !== null)!;
    assert.deepEqual([lrow.homeName, lrow.homeScore, lrow.awayScore, lrow.awayName, lrow.result], [name(m!.p2!), 1, 5, name(m!.p1), "M"]);
    assert.equal(loser.honours.tournamentRunnerUp, 1);

    const png = await renderPlayerProfileImage({ profile: winner, avatarPath: null, teamLogoPath: null });
    assert.ok(png.length > 1000);
    const json = JSON.stringify(buildPlayerProfileEmbeds(winner, null).map((e) => e.toJSON()));
    assert.ok(!json.includes("1v1 Turnuvaları"));
    assert.ok(json.includes("Turnuva Şampiyonluğu"));
  });
});

describe("1v1 turnuva: yeni görseller", () => {
  const bm = (sources: number[], p1: string | null = "A", p2: string | null = "B"): BracketMatch => ({ p1, p2, s1: null, s2: null, winner: null, bye: false, note: "", sources });
  it("simetrik ağaç: finalin iki kaynağı iki yarıya ayrılır, alt turlar yarısını devralır", () => {
    const rounds = [
      { label: "ÇF", matches: [bm([]), bm([]), bm([]), bm([], "D", null)] },
      { label: "YF", matches: [bm([0, 1]), bm([2, 3])] },
      { label: "Final", matches: [bm([0, 1])] },
    ];
    assert.deepEqual(bracketSides(rounds), [[0, 0, 1, 1], [0, 1], [-1]]);
  });
  it("56 oyunculuk ağaç ve 28 maçlık fikstür çizilir", async () => {
    const r1 = Array.from({ length: 28 }, () => bm([]));
    const up = (n: number) => Array.from({ length: Math.ceil(n / 2) }, (_, i) => bm(2 * i + 1 < n ? [2 * i, 2 * i + 1] : [2 * i], null, null));
    const rounds = [{ label: "Son 64", matches: r1 }];
    for (let n = 28; n > 1; n = Math.ceil(n / 2)) rounds.push({ label: "x", matches: up(n) });
    assert.equal(rounds.length, 6);
    const png = await renderTournamentBracket({ title: "TYL 1v1", seasonNumber: 1, chip: "ELEME AĞACI", note: "1v1", rounds });
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
    const fx = await renderTournamentFixture({ title: "TYL 1v1", seasonNumber: null, chip: "Son 64 · 28 MAÇ", note: "1v1", matches: r1.map((m, i) => ({ ...m, no: i + 1 })) });
    assert.equal(fx.subarray(1, 4).toString("ascii"), "PNG");
  });
});

describe("1v1 turnuva: görünüm", () => {
  it("handler kayıtlı; customId'ler 100 karakteri aşmaz", () => {
    assert.ok(componentHandlers.some((h) => h.prefix === "tv"));
    for (const id of [TV_IDS.forfeitPick(123456789, 987654321), TV_IDS.reportForm(123456789), TV_IDS.cancelConfirm(99999)]) assert.ok(id.length <= 100);
  });

  it("formlar ve kartlar kurulur", () => {
    const t = { id: 1, guildId: G, seasonId: null, name: "Kupa", status: "open" as const, applyChannelId: "1", fixtureChannelId: "2", matchChannelId: "3", applyMessageId: null, bracketMessageId: null, totalRounds: 0, currentRound: 0, championPlayerId: null, createdAt: "", startedAt: null, finishedAt: null };
    assert.equal(buildSetupModal(TV_IDS.createForm, null).toJSON().components.length, 4);
    assert.equal(buildApplyModal(t).toJSON().components.length, 2);
    assert.equal(buildSwapModal(t).toJSON().components.length, 4);
    for (const status of ["open", "closed", "running", "finished"] as const) {
      const card = buildCard({ ...t, status, currentRound: 1 }, { entries: 3, roundText: null, roundDone: 0, roundTotal: 0, championName: null });
      assert.ok(card.components[0]!.components.length <= 5);
      assert.equal(card.components.some((r) => r.components.some((c) => (c.toJSON() as { custom_id: string }).custom_id === TV_IDS.swap(1))), status === "open" || status === "closed");
      const ids = card.components.flatMap((r) => r.components).map((c) => (c.toJSON() as { custom_id: string }).custom_id);
      assert.equal(new Set(ids).size, ids.length);
      // Discord yalnızca gerçek emojiyi kabul eder; "↻" gibi bir karakter tüm kartı "Invalid emoji" ile düşürür.
      for (const c of card.components.flatMap((r) => r.components)) {
        const name = (c.toJSON() as { emoji?: { name?: string } }).emoji?.name ?? "";
        assert.match(name, new RegExp("^\\p{RGI_Emoji}$", "v"), `geçersiz buton emojisi: ${name}`);
      }
    }
    assert.equal(buildManager([t], new Map([[1, 3]])).components.length, 2);
    const m: TMatch = { id: 5, tournamentId: 1, round: 1, slot: 1, p1: 1, p2: 2, status: "reported", p1Score: 3, p2Score: 1, winner: null, forfeit: false, reportedBy: 1, decidedBy: null, decidedAt: null, threadId: null };
    const names = { p1: "A", p2: "B", p1UserId: "1", p2UserId: "2" };
    const rc = buildReportCard(m, names, "A");
    const rcIds = rc.components[0]!.components.map((c) => (c.toJSON() as { custom_id: string }).custom_id);
    assert.equal(new Set(rcIds).size, rcIds.length);
    assert.equal(buildMatchButtons(m).components.length, 3);
  });

  it("görseller sezonsuz da çizilir (fikstür, ağaç, şampiyon)", async () => {
    const team = (name: string) => ({ name, logoPath: null });
    const fx = await renderCupFixtureImage({ cupName: "Kupa", seasonNumber: null, title: "Kupa", chip: "Yarı Final", rows: [{ tag: "1", tagSmall: "MAÇ", home: team("Ali"), away: team("BAY"), score: null, sub: "bay geçti" }], note: "1v1" });
    assert.ok(fx.length > 1000);
    const br = await renderBracketImage({ cupName: "Kupa", seasonNumber: null, chip: "ELEME AĞACI", note: "1v1", rounds: [{ label: "Yarı Final", ties: [{ first: team("A"), second: team("B"), aggFirst: 3, aggSecond: 1, detail: "", winner: "first" }, { first: team("C"), second: team("BAY"), aggFirst: null, aggSecond: null, detail: "bay", winner: "first" }] }, { label: "Final", ties: [{ first: team("A"), second: team("C"), aggFirst: null, aggSecond: null, detail: "", winner: null }] }] });
    assert.ok(br.length > 1000);
    const ch = await renderCupChampionImage({ cupName: "Kupa", seasonNumber: null, team: team("Ali"), finalLine: "Final · Ali 2 - 1 Veli", path: ["Yarı Final · bay geçti"], roster: [] });
    assert.ok(ch.length > 1000);
  });
});
