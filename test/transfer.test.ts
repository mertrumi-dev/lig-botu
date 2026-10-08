import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { ComponentType } from "discord.js";
import { openDatabase, type Database } from "../src/db/index.ts";
import { createLeague, findLeagueById, finishLeague, getLeagueTeamIds, markPosted, setTransferWindow, startLeague } from "../src/db/leagues.ts";
import { approve, insertPending } from "../src/db/players.ts";
import { getOrCreateSeason } from "../src/db/seasons.ts";
import { approveApplication, createApplication, findActiveByPlayer, getRoster } from "../src/db/teams.ts";
import {
  TransferError,
  applyForcedTransfer,
  applyTransferApproval,
  closeTransfer,
  createTransfer,
  findPendingTransferByPlayer,
  findTransferById,
  isFreeAgent,
  listPendingTransfers,
  releaseMember,
} from "../src/db/transfers.ts";
import { generateDoubleRoundRobin } from "../src/lig/fixture.ts";
import { setLevel } from "../src/logger.ts";
import { TEAM_SIZE_MAX } from "../src/takim/validation.ts";
import { TRANSFER_IDS, buildForcedTransferModal, buildReleaseMessage, buildTransferMessage, buildWindowOpenMessage } from "../src/transfer/view.ts";

const GUILD = "1000";

describe("transfer deposu", () => {
  let dir: string;
  let db: Database;
  let seasonId: number;
  const teamIds: number[] = [];
  const free: number[] = []; // takımsız oyuncular
  const original: Array<{ team: number; playerId: number; role: string }> = [];
  let leagueId: number;

  before(() => {
    setLevel("error");
    dir = mkdtempSync(join(tmpdir(), "lig-transfer-test-"));
    db = openDatabase(dir);
    seasonId = getOrCreateSeason(db, GUILD, 15).id;
    let u = 0;
    const player = () => {
      const p = insertPending(db, { guildId: GUILD, discordUserId: `u${u}`, gameName: `P${u}`, gameId: `#id${u}`, avatarPath: "x" });
      approve(db, p.id, "s");
      u += 1;
      return p.id;
    };
    for (let t = 0; t < 2; t++) {
      const roster = [0, 1, 2, 3].map((i) => ({ playerId: player(), role: (i === 0 ? "c1" : i === 1 ? "c2" : "player") as "c1" | "c2" | "player" }));
      const app = createApplication(db, { seasonId, guildId: GUILD, name: `Takım ${t}`, nameKey: `takım ${t}`, logoPath: "l", submittedBy: "u0", roster });
      approveApplication(db, app.id, "s");
      teamIds.push(app.id);
    }
    for (let i = 0; i < 6; i++) free.push(player());
    for (const t of teamIds) for (const m of getRoster(db, t)) original.push({ team: t, playerId: m.playerId, role: m.role });
  });
  after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    db.exec("DELETE FROM transfers; DELETE FROM releases; DELETE FROM matches; DELETE FROM league_teams; DELETE FROM leagues;");
    // Kadrolar başlangıç durumuna dönsün (4'er kişi; takımsızlar takımsız).
    db.exec("DELETE FROM team_members");
    for (const m of original) db.prepare("INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, ?)").run(m.team, seasonId, m.playerId, m.role);
    const l = createLeague(db, { guildId: GUILD, seasonId, name: "Süper Lig", nameKey: "süper lig", teamCount: 2, fixtureChannelId: "cf", standingsChannelId: "cs", createdBy: "o", teamIds });
    leagueId = l.id;
  });

  it("transfer dönemi: aç/kapat tek kez; bitmiş ligde açılmaz", () => {
    assert.equal(setTransferWindow(db, leagueId, true, "m1"), true);
    assert.equal(setTransferWindow(db, leagueId, true, "m2"), false, "zaten açık");
    let l = findLeagueById(db, leagueId)!;
    assert.equal(l.transferOpen, true);
    assert.equal(l.transferMessageId, "m1");
    assert.equal(setTransferWindow(db, leagueId, false), true);
    l = findLeagueById(db, leagueId)!;
    assert.equal(l.transferOpen, false);
    assert.equal(l.transferMessageId, "m1", "mesaj ID'si korunur (düzenlenir)");
    startLeague(db, leagueId, generateDoubleRoundRobin(getLeagueTeamIds(db, leagueId)), new Date());
    markPosted(db, leagueId, 2, null);
    finishLeague(db, leagueId);
    assert.equal(setTransferWindow(db, leagueId, true), false, "bitmiş lig");
  });

  it("transfer talebi: yalnızca takımsız oyuncu, oyuncu başına tek bekleyen, kadro (bekleyenler dahil) en fazla 7; onayda kadroya girer", () => {
    const team = teamIds[0]!;
    const captainPlayer = getRoster(db, teamIds[1]!)[2]!.playerId; // başka takımın oyuncusu
    assert.throws(() => createTransfer(db, { leagueId, seasonId, teamId: team, playerId: captainPlayer, requestedBy: "cap" }), (e: unknown) => e instanceof TransferError && e.code === "has_team");
    const t1 = createTransfer(db, { leagueId, seasonId, teamId: team, playerId: free[0]!, requestedBy: "cap" });
    assert.equal(t1.status, "pending");
    assert.throws(() => createTransfer(db, { leagueId, seasonId, teamId: teamIds[1]!, playerId: free[0]!, requestedBy: "cap2" }), (e: unknown) => e instanceof TransferError && e.code === "pending_exists");
    assert.equal(findPendingTransferByPlayer(db, free[0]!)?.id, t1.id);
    assert.equal(listPendingTransfers(db, leagueId).length, 1);
    // Kadro 4 + bekleyen 1 → 2 talep daha sığar (7), üçüncüsü dolu.
    createTransfer(db, { leagueId, seasonId, teamId: team, playerId: free[1]!, requestedBy: "cap" });
    createTransfer(db, { leagueId, seasonId, teamId: team, playerId: free[2]!, requestedBy: "cap" });
    assert.throws(() => createTransfer(db, { leagueId, seasonId, teamId: team, playerId: free[3]!, requestedBy: "cap" }), (e: unknown) => e instanceof TransferError && e.code === "roster_full");
    // Onay: kadroya girer, takımsız değil artık.
    const r = applyTransferApproval(db, t1.id, "staff");
    assert.equal(r.ok, true);
    assert.equal(getRoster(db, team).length, 5);
    assert.equal(findActiveByPlayer(db, seasonId, free[0]!)?.role, "player");
    assert.equal(isFreeAgent(db, seasonId, free[0]!), false);
    assert.deepEqual(applyTransferApproval(db, t1.id, "staff"), { ok: false, code: "not_pending" }, "ikinci onay");
    // Red ve iptal yalnızca bekleyende.
    const t2 = listPendingTransfers(db, leagueId)[0]!;
    assert.equal(closeTransfer(db, t2.id, "rejected", "staff"), true);
    assert.equal(closeTransfer(db, t2.id, "cancelled", "cap"), false);
    assert.equal(findTransferById(db, t2.id)!.status, "rejected");
    // Onay anında oyuncu başka takıma girmişse has_team.
    const t3 = listPendingTransfers(db, leagueId)[0]!;
    db.prepare("INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, 'player')").run(teamIds[1]!, seasonId, t3.playerId);
    assert.deepEqual(applyTransferApproval(db, t3.id, "staff"), { ok: false, code: "has_team" });
    assert.equal(findTransferById(db, t3.id)!.status, "pending", "karar verilmedi; yetkili reddeder");
  });

  it("fesih: yalnızca 'player' rolündeki üye; kaptan feshedilemez; kadrodan çıkar, takımsız olur", () => {
    const team = teamIds[0]!;
    const roster = getRoster(db, team);
    const c1 = roster.find((m) => m.role === "c1")!.playerId;
    const p = roster.find((m) => m.role === "player")!.playerId;
    assert.throws(() => releaseMember(db, { leagueId, seasonId, teamId: team, playerId: c1, kind: "captain", releasedBy: "cap" }), (e: unknown) => e instanceof TransferError && e.code === "not_player");
    assert.throws(() => releaseMember(db, { leagueId, seasonId, teamId: team, playerId: free[0]!, kind: "captain", releasedBy: "cap" }), (e: unknown) => e instanceof TransferError && e.code === "not_member");
    const rel = releaseMember(db, { leagueId, seasonId, teamId: team, playerId: p, kind: "self", releasedBy: "u2" });
    assert.equal(rel.kind, "self");
    assert.equal(getRoster(db, team).length, 3);
    assert.equal(isFreeAgent(db, seasonId, p), true, "feshedilen oyuncu artık transfer edilebilir");
    const t = createTransfer(db, { leagueId, seasonId, teamId: teamIds[1]!, playerId: p, requestedBy: "cap2" });
    assert.equal(t.status, "pending");
  });

  it("zorunlu transfer: takımı varsa önce zorunlu fesih (kaptan hariç), hedefe girer, bekleyen talebi iptal olur; kadro doluysa hata", () => {
    const from = teamIds[0]!;
    const to = teamIds[1]!;
    const p = getRoster(db, from).find((m) => m.role === "player")!.playerId;
    const pending = createTransfer(db, { leagueId, seasonId, teamId: to, playerId: free[0]!, requestedBy: "cap2" });
    const r = applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: leagueId, seasonId, teamId: to, playerId: p, by: "staff", reason: "ticket #12" });
    assert.equal(r.release?.kind, "forced");
    assert.equal(r.release?.teamId, from);
    assert.equal(r.transfer.kind, "forced");
    assert.equal(r.transfer.status, "approved");
    assert.equal(findActiveByPlayer(db, seasonId, p)?.application.id, to);
    assert.equal(getRoster(db, from).length, 3);
    assert.equal(getRoster(db, to).length, 5);
    assert.equal(findTransferById(db, pending.id)!.status, "pending", "başka oyuncunun talebi etkilenmez");
    // Takımsız oyuncuya zorunlu transfer: fesih yok; bekleyen kendi talebi iptal.
    const r2 = applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: null, seasonId, teamId: from, playerId: free[0]!, by: "staff" });
    assert.equal(r2.release, null);
    assert.equal(findTransferById(db, pending.id)!.status, "cancelled");
    // Kaptan zorunlu transfer edilemez; aynı takıma tekrar edilemez.
    const c1 = getRoster(db, from).find((m) => m.role === "c1")!.playerId;
    assert.throws(() => applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: leagueId, seasonId, teamId: to, playerId: c1, by: "staff" }), (e: unknown) => e instanceof TransferError && e.code === "not_player");
    assert.throws(() => applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: leagueId, seasonId, teamId: to, playerId: p, by: "staff" }), (e: unknown) => e instanceof TransferError && e.code === "has_team");
    // Hedef dolunca hata; hiçbir şey değişmez (fesih de geri alınır).
    for (const id of [free[1]!, free[2]!]) db.prepare("INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, 'player')").run(to, seasonId, id);
    assert.equal(getRoster(db, to).length, TEAM_SIZE_MAX);
    const q = getRoster(db, from).find((m) => m.role === "player")!.playerId;
    assert.throws(() => applyForcedTransfer(db, { targetLeagueId: leagueId, sourceLeagueId: leagueId, seasonId, teamId: to, playerId: q, by: "staff" }), (e: unknown) => e instanceof TransferError && e.code === "roster_full");
    assert.equal(findActiveByPlayer(db, seasonId, q)?.application.id, from, "işlem geri alındı");
  });
});

describe("transfer görünümleri (saf)", () => {
  const player = { discordUserId: "u1", gameName: "Paz", gameId: "#c48f57" };
  const team = { id: 3, name: "Hannover", roleId: "r3" };
  const base = { id: 9, leagueId: 1, seasonId: 1, teamId: 3, playerId: 1, kind: "transfer" as const, status: "pending" as const, requestedBy: "cap", decidedBy: null, decidedAt: null, messageId: null, createdAt: "x" };

  it("dönem mesajı: 3 buton, takım rolleri etiketli", () => {
    const m = buildWindowOpenMessage({ id: 1, name: "Süper Lig" }, ["r1", "r2"]);
    assert.equal(m.content, "<@&r1> <@&r2>");
    assert.deepEqual(m.components[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id), [TRANSFER_IDS.transfer(1), TRANSFER_IDS.release(1), TRANSFER_IDS.selfRelease(1)]);
  });

  it("transfer mesajı: bekleyende iptal + onay/red butonları ve oyuncu etiketi; karar sonrası butonsuz", () => {
    const pending = buildTransferMessage({ transfer: base, player, team });
    assert.equal(pending.content, "<@u1>");
    assert.match(pending.embeds[0]!.toJSON().description ?? "", /\*\*Paz\*\*#c48f57 \(<@u1>\), \*\*Hannover\*\* takımına transfer edildi\./);
    assert.deepEqual(pending.components[0]!.toJSON().components.map((c) => (c as { custom_id: string }).custom_id), [TRANSFER_IDS.cancel(9), TRANSFER_IDS.approve(9), TRANSFER_IDS.reject(9)]);
    const approved = buildTransferMessage({ transfer: { ...base, status: "approved", decidedBy: "staff" }, player, team, rosterSize: 5 });
    assert.equal(approved.components.length, 0);
    assert.match(approved.embeds[0]!.toJSON().description ?? "", /Onaylandı.*<@staff>.*kadro 5 kişi/);
    const forced = buildTransferMessage({ transfer: { ...base, kind: "forced", status: "approved", decidedBy: "staff" }, player, team });
    assert.match(forced.embeds[0]!.toJSON().title ?? "", /Zorunlu transfer/);
  });

  it("fesih mesajı: tür ve kadro uyarısı", () => {
    const rel = { id: 4, leagueId: 1, seasonId: 1, teamId: 3, playerId: 1, kind: "captain" as const, releasedBy: "cap", reason: null, messageId: null, createdAt: "x" };
    const m = buildReleaseMessage({ release: rel, player, team, rosterSize: 3 });
    assert.match(m.embeds[0]!.toJSON().description ?? "", /kaptan tarafından feshedildi \(<@cap>\)/);
    assert.match(m.embeds[0]!.toJSON().description ?? "", /kadro 3 kişi ⚠️/);
    const forced = buildReleaseMessage({ release: { ...rel, kind: "forced", releasedBy: "staff", reason: "ticket" }, player, team, rosterSize: 4 });
    assert.match(forced.embeds[0]!.toJSON().description ?? "", /zorunlu fesih.*<@staff>/);
    assert.match(forced.embeds[0]!.toJSON().description ?? "", /Sebep: ticket/);
  });

  it("zorunlu transfer formu: kişi seçici + yeni oyuncu isim/ID + takım listesi (en fazla 25) + sebep", () => {
    const teams = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, name: `T${i + 1}`, size: 4 }));
    const modal = buildForcedTransferModal(teams).toJSON();
    assert.equal(modal.custom_id, TRANSFER_IDS.forcedForm);
    const comps = modal.components as unknown as Array<{ component: { type: number; custom_id: string; options?: unknown[] } }>;
    assert.deepEqual(comps.map((c) => [c.component.type, c.component.custom_id]), [[ComponentType.UserSelect, "oyuncu"], [ComponentType.TextInput, "kimlik"], [ComponentType.StringSelect, "takim"], [ComponentType.TextInput, "sebep"]]);
    assert.equal(comps[2]!.component.options!.length, 25);
  });
});
