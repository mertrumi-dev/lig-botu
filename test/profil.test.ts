import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, getLeagueTeamIds, markPosted, startLeague } from "../src/db/leagues.ts";
import { listMatches } from "../src/db/matches.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { approveReport, createReport, upsertStat } from "../src/db/reports.ts";
import { openScheduling, resolveForfeit } from "../src/db/scheduling.ts";
import { getCurrentSeason, getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication } from "../src/db/teams.ts";
import { applyForcedTransfer, releaseMember } from "../src/db/transfers.ts";
import { embedsLength } from "../src/kurallar/card.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";
import { loadPlayerProfile, loadTeamProfile, membershipsOf, searchPlayers, searchTeams } from "../src/profil/data.ts";
import { renderPlayerProfileImage, renderTeamProfileImage } from "../src/profil/image.ts";
import { buildPlayerProfileEmbeds, buildTeamProfileEmbeds } from "../src/profil/view.ts";

const GUILD = "1000";

describe("profiller (veritabanı)", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  let leagueId: number;
  const teamIds: number[] = [];
  const players: number[][] = [];
  const DEADLINE = "2026-06-01T17:00:00.000Z"; // maçların "oynanma" tarihi (saat ayarlama süresi)

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-profil-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    let u = 0;
    for (let t = 0; t < 2; t++) {
      const roster = [] as Array<{ playerId: number; role: "c1" | "c2" | "player" }>;
      const ids: number[] = [];
      for (let i = 0; i < 4; i++) {
        const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `Oyuncu${u}`, gameId: `#id${u}`, avatarPath: "x", position: i === 0 ? "gk" : i === 1 ? "def" : "fw" });
        approve(db, p.id, "s");
        roster.push({ playerId: p.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
        ids.push(p.id);
        u += 1;
      }
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
      players.push(ids);
    }
    // Takımlar "geçmişte" onaylandı ki maçlar kadro aralığına düşsün.
    db.prepare("UPDATE team_applications SET decided_at = '2026-01-01T00:00:00.000Z'").run();
    const l = createLeague(db, { guildId: GUILD, seasonId, name: "Süper Lig", nameKey: "süper lig", teamCount: 2, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
    startLeague(db, l.id, generateDoubleRoundRobin(getLeagueTeamIds(db, l.id)), new Date());
    markPosted(db, l.id, 2, null);
    leagueId = l.id;
    openScheduling(db, leagueId, 1, new Date(DEADLINE));
    openScheduling(db, leagueId, 2, new Date("2026-06-02T17:00:00.000Z"));
    // 1. hafta: Takım 0 (ev) 3-1 Takım 1 — onaylı, istatistikli. 2. hafta: Takım 1 hükmen kaybetti (Takım 0 3-0).
    const [m1, m2] = listMatches(db, leagueId);
    const home1 = m1!.homeTeamId === teamIds[0] ? 0 : 1;
    const r1 = createReport(db, { matchId: m1!.id, leagueId, round: 1, homeTeamId: m1!.homeTeamId, awayTeamId: m1!.awayTeamId, homeScore: home1 === 0 ? 3 : 1, awayScore: home1 === 0 ? 1 : 3, reportedBy: "c", reporterTeamId: m1!.homeTeamId, media: [] });
    upsertStat(db, r1.id, teamIds[0]!, players[0]![2]!, 2, 1, 0);
    upsertStat(db, r1.id, teamIds[0]!, players[0]![3]!, 1, 0, 0);
    upsertStat(db, r1.id, teamIds[1]!, players[1]![2]!, 1, 0, 0);
    approveReport(db, r1.id, "staff");
    assert.equal(resolveForfeit(db, m2!.id, teamIds[1]!, null, 3), true);
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("oyuncu profili: kadrodayken oynanan maçlar, G-B-M, gol/asist, maçın adamı, sezon satırları, kariyer", () => {
    const scorer = players[0]![2]!;
    const p = loadPlayerProfile(db, scorer, getCurrentSeason(db, GUILD))!;
    assert.equal(p.player.gameName, "Oyuncu2");
    assert.equal(p.current?.team?.name, "Takım 0");
    assert.equal(p.current?.team?.role, "player");
    assert.equal(p.current?.leagueName, "Süper Lig");
    assert.equal(p.current?.matches, 2, "1. hafta + hükmen maçı (kadrodayken)");
    assert.deepEqual([p.current?.won, p.current?.drawn, p.current?.lost], [2, 0, 0]);
    assert.deepEqual([p.current?.goals, p.current?.assists, p.current?.cleanSheets], [2, 1, 0]);
    assert.equal(p.current?.potw, 1, "1. haftanın adamı (2 gol 1 asist)");
    assert.equal(p.current?.totw, 1);
    assert.deepEqual(p.career, { matches: 2, goals: 2, assists: 1, cleanSheets: 0 });
    assert.deepEqual(p.seasons, [{ seasonNumber: 15, leagueName: "Süper Lig", teamName: "Takım 0", matches: 2, goals: 2, assists: 1, cleanSheets: 0 }]);
    assert.equal(p.recentMatches.length, 2);
    assert.equal(p.recentMatches[0]!.playRound, 2, "en yeni maç önce");
    assert.equal(p.recentMatches[0]!.forfeit, true);
    assert.equal(p.recentMatches[1]!.goals, 2);
    assert.deepEqual(p.teams, [{ seasonNumber: 15, teamName: "Takım 0", role: "player", current: true }]);
    assert.deepEqual(p.transfers, []);
    assert.deepEqual(p.honours, { champion: 0, goals: 0, assists: 0, cleanSheets: 0, potw: 1, totw: 1 });
    // Kaybeden takımın oyuncusu: 2 maç, 0-0-2; istatistiksiz kaleci de 2 maç sayar.
    const loserGk = loadPlayerProfile(db, players[1]![0]!, getCurrentSeason(db, GUILD))!;
    assert.equal(loserGk.current?.matches, 2);
    assert.deepEqual([loserGk.current?.won, loserGk.current?.lost], [0, 2]);
    assert.equal(loserGk.current?.team?.role, "c1");
  });

  it("fesih ve zorunlu transfer sonrası: eski takımdaki maçlar sayılır, yeni takımda sayılmaz; transfer satırları ve kariyer", () => {
    const moved = players[1]![3]!; // Takım 1 oyuncusu
    releaseMember(db, { leagueId, seasonId, teamId: teamIds[1]!, playerId: moved, kind: "captain", releasedBy: "cap" });
    const r = applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: leagueId, seasonId, teamId: teamIds[0]!, playerId: moved, by: "staff" });
    assert.equal(r.release, null, "zaten takımsızdı");
    const ms = membershipsOf(db, moved);
    assert.equal(ms.length, 2);
    assert.equal(ms[0]!.teamId, teamIds[1], "eski takım: fesihle bitti");
    assert.notEqual(ms[0]!.to, null);
    assert.equal(ms[1]!.teamId, teamIds[0], "yeni takım: şimdi başladı");
    assert.equal(ms[1]!.to, null);
    const p = loadPlayerProfile(db, moved, getCurrentSeason(db, GUILD))!;
    assert.equal(p.current?.team?.name, "Takım 0");
    assert.equal(p.current?.matches, 2, "eski takımla oynanan 2 maç (tarihleri fesihten önce)");
    assert.deepEqual([p.current?.won, p.current?.lost], [0, 2], "Takım 1'in sonuçları");
    assert.equal(p.seasons.length, 1);
    assert.equal(p.seasons[0]!.teamName, "Takım 1");
    assert.deepEqual(p.transfers.map((t) => t.kind), ["forced", "release_captain"], "en yeni önce");
    assert.deepEqual(p.teams.map((t) => [t.teamName, t.current]), [["Takım 1", false], ["Takım 0", true]]);
  });

  it("takım profili: puan durumu, form, içerde/dışarda oranları, kadro istatistikleri, transferler", () => {
    const t = loadTeamProfile(db, teamIds[0]!)!;
    assert.equal(t.team.name, "Takım 0");
    assert.equal(t.league?.name, "Süper Lig");
    assert.equal(t.captains.length, 2);
    assert.equal(t.standing?.rank, 1);
    assert.equal(t.standing?.total, 2);
    assert.deepEqual([t.standing?.row.won, t.standing?.row.points], [2, 6]);
    assert.deepEqual(t.form, ["G", "G"]);
    assert.equal(t.matches.length, 2);
    assert.deepEqual(t.stats.total, { won: 2, drawn: 0, lost: 0 });
    assert.equal(t.stats.home.won + t.stats.away.won, 2);
    assert.equal(t.stats.goalsFor, 6);
    assert.equal(t.stats.goalsAgainst, 1);
    assert.equal(t.stats.cleanSheets, 1, "hükmen 3-0");
    assert.equal(t.stats.biggestWin?.playRound, 2);
    assert.equal(t.roster.length, 5, "zorunlu transferle gelen dahil");
    const scorer = t.roster.find((r) => r.player.gameName === "Oyuncu2")!;
    assert.deepEqual([scorer.matches, scorer.goals, scorer.assists], [2, 2, 1]);
    assert.equal(t.roster[0]!.position, "gk", "kadro mevki sırasına göre");
    assert.equal(t.transfers.in.length, 1);
    assert.equal(t.transfers.in[0]!.kind, "forced");
    assert.deepEqual(t.history, []);
    assert.deepEqual(t.allTimeScorers.map((s) => s.name), ["Oyuncu2", "Oyuncu3"]);
    const loser = loadTeamProfile(db, teamIds[1]!)!;
    assert.equal(loser.standing?.rank, 2);
    assert.deepEqual(loser.form, ["M", "M"]);
    assert.equal(loser.stats.forfeitLosses, 1);
    assert.equal(loser.transfers.out.length, 1);
    assert.equal(loser.transfers.out[0]!.kind, "captain");
  });

  it("arama: isim/ID ile oyuncu, adla takım (en fazla 25)", () => {
    assert.equal(searchPlayers(db, GUILD, "oyuncu2")[0]?.gameName, "Oyuncu2");
    assert.equal(searchPlayers(db, GUILD, "#id3")[0]?.gameName, "Oyuncu3");
    assert.equal(searchPlayers(db, GUILD, "").length, 8);
    assert.equal(searchPlayers(db, GUILD, "yok").length, 0);
    assert.deepEqual(searchTeams(db, seasonId, "1").map((t) => t.name), ["Takım 1"]);
  });

  it("kartlar Discord sınırlarına sığar", () => {
    const p = loadPlayerProfile(db, players[0]![2]!, getCurrentSeason(db, GUILD))!;
    const pe = buildPlayerProfileEmbeds(p, "profil-1.png");
    assert.equal(pe.length, 3);
    assert.ok(embedsLength(pe) <= 6000, `oyuncu ${embedsLength(pe)}`);
    assert.match(pe[0]!.toJSON().description ?? "", /KARİYER MAÇI/);
    assert.equal(pe[0]!.toJSON().thumbnail?.url, "attachment://profil-1.png");
    const t = loadTeamProfile(db, teamIds[0]!)!;
    const te = buildTeamProfileEmbeds(t, null);
    assert.equal(te.length, 4);
    assert.match(te[0]!.toJSON().description ?? "", /P\.Değeri : \*\*[0-9]+,[0-9][0-9] M €\*\*/);
    assert.ok(embedsLength(te) <= 6000, `takım ${embedsLength(te)}`);
    assert.match(te[0]!.toJSON().fields?.[0]?.value ?? "", /\*\*1\.\*\* \/ 2/);
    // Büyük lig: 10 takım (18 maç), 7 kişilik kadro → yine sınır içinde.
    const big = {
      ...t,
      matches: Array.from({ length: 18 }, (_, i) => ({ ...t.matches[0]!, playRound: i + 1, round: i + 1, result: i % 3 === 0 ? ("G" as const) : i % 3 === 1 ? ("B" as const) : ("M" as const), homeName: "Uzun Takım Adı Burada", awayName: "Başka Uzun Takım Adı" })),
      roster: Array.from({ length: 7 }, (_, i) => ({ ...t.roster[0]!, player: { ...t.roster[0]!.player, gameName: `Çok Uzun Oyuncu Adı ${i}` } })),
      transfers: { in: Array.from({ length: 6 }, (_, i) => ({ at: "2026-06-01T00:00:00Z", playerName: `Gelen ${i}`, kind: "transfer" as const })), out: Array.from({ length: 6 }, (_, i) => ({ at: "2026-06-01T00:00:00Z", playerName: `Giden ${i}`, kind: "self" as const })) },
      history: Array.from({ length: 6 }, (_, i) => ({ seasonNumber: 14 - i, leagueName: "Premier Lig", rank: 3, total: 10, champion: i === 0 })),
    };
    const bigEmbeds = buildTeamProfileEmbeds(big, null);
    assert.ok(embedsLength(bigEmbeds) <= 6000, `büyük takım ${embedsLength(bigEmbeds)}`);
  });

  it("profil görselleri (Maçkolik düzeni): geçerli PNG, 1400 genişlik, içerik arttıkça uzar; resim/logo yoksa da çizilir", async () => {
    const pngSize = (b: Buffer) => ({ sig: b.subarray(1, 4).toString(), w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
    const p = loadPlayerProfile(db, players[0]![2]!, getCurrentSeason(db, GUILD))!;
    const pi = pngSize(await renderPlayerProfileImage({ profile: p, avatarPath: null, teamLogoPath: null }));
    assert.equal(pi.sig, "PNG");
    assert.equal(pi.w, 1400);
    assert.ok(pi.h > 1000 && pi.h < 9000, `oyuncu yüksekliği ${pi.h}`);
    const t = loadTeamProfile(db, teamIds[0]!)!;
    const small = pngSize(await renderTeamProfileImage({ profile: t, logoPath: null }));
    assert.equal(small.sig, "PNG");
    assert.equal(small.w, 1400);
    const bigger = { ...t, roster: Array.from({ length: 7 }, (_, i) => ({ ...t.roster[0]!, player: { ...t.roster[0]!.player, gameName: `Çok Uzun Oyuncu Adı ${i}` } })) };
    const big = pngSize(await renderTeamProfileImage({ profile: bigger, logoPath: "/yok/logo.png" }));
    assert.ok(big.h > small.h, `kadro büyüyünce görsel uzamalı (${small.h} → ${big.h})`);
  });

  it("oyuncu profili: Discord profil fotoğrafı verilirse kayıttaki resmin yerine çizilir; bozuk veri kartı düşürmez", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(64, 64);
    const g = c.getContext("2d");
    g.fillStyle = "#00ff00";
    g.fillRect(0, 0, 64, 64);
    const p = loadPlayerProfile(db, players[0]![2]!, getCurrentSeason(db, GUILD))!;
    const plain = await renderPlayerProfileImage({ profile: p, avatarPath: null, teamLogoPath: null });
    const withAvatar = await renderPlayerProfileImage({ profile: p, discordAvatar: c.toBuffer("image/png"), avatarPath: null, teamLogoPath: null });
    assert.notDeepEqual(withAvatar, plain);
    const broken = await renderPlayerProfileImage({ profile: p, discordAvatar: Buffer.from("bozuk"), avatarPath: null, teamLogoPath: null });
    assert.deepEqual(broken, plain, "okunamayan fotoğraf → baş harfler");
  });
});
