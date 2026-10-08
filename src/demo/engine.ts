// Demo motoru: "Oynat" sonrası belirli aralıklarla (hız) tek bir adım atar. Her adım, gerçek bir kaptanın / yetkilinin / oyuncunun
// butona basınca yapacağı işin aynısını botun kendi fonksiyonlarıyla yapar: saat teklifi → karşı teklif / kabul / erteleme talebi,
// sonuç bildirimi (sahte ekran görüntüsüyle) → istatistik → rakip teyidi → yetkili onayı, hafta bitince sıradaki hafta, sezon sonunda
// arşiv + şampiyonluk görselleri. Aralarda Rush kuyruğu dolar, 2v2 / 3v3 / 4v4 (Hazırlık) lobileri kurulup eşleşir.
// Durum tamamen veritabanından okunur (bot yeniden başlarsa kaldığı yerden devam eder). Demo sürerken kimse etiketlenmez.

import type { Guild, MessageCreateOptions, MessageMentionOptions } from "discord.js";
import { postReview, publishApproval, refreshReviewCard } from "../discord/components/mac.ts";
import { banUntil, activePartyOf, acceptParty, createParty, findParty, getRating, listQueue, matchPlayers, openMatchOf, partyMembers, reportEloMatch, searchingParties, setPartyMessage, startSearching, voteEloMatch, joinRushQueue, leaderboard, type EloMatch } from "../db/elo.ts";
import { findLeagueById, getLeagueTeamIds, postNow, type League } from "../db/leagues.ts";
import { listMatchesPlayedIn, maxRound, type Match } from "../db/matches.ts";
import { findById } from "../db/players.ts";
import { approveReport, createReport, findReportByMatch, listReportTeams, markStatsSubmitted, setOpponentConfirm, upsertStat, type MatchReport } from "../db/reports.ts";
import { acceptProposal, addProposal, findScheduling, requestPostpone, resolveMutualPostpone, type MatchScheduling } from "../db/scheduling.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { finalizeAndAnnounce, postLobbyCard, postReportCard, profileView, refreshLobbyCard, refreshReportCard, refreshRushQueue, shouldAutoFinalize, tryMatchParties, tryStartRush } from "../elo/flow.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import { profilePayload } from "../elo/images.ts";
import { MODES, RUSH_GOALKEEPERS, RUSH_SIZE, type EloMode } from "../elo/rating.ts";
import { playerOfWeek } from "../istatistik/rank.ts";
import { leagueTotals, roundTotals } from "../istatistik/stats.ts";
import { archiveLeague, closeBlockers, postSeasonSummary } from "../lig/archive.ts";
import { runDuePosts } from "../lig/scheduler.ts";
import { POSTPONE_RIGHTS_PER_HALF } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { playerProfilePayload, teamProfilePayload } from "../profil/payload.ts";
import { applyAuto, applyUnilateralPostpone, closeProposalMessage, finishMatchThread, postDailyMatch, sendProposalMessage, sendToMatch } from "../saat/flow.ts";
import { loadMatchView } from "../saat/state.ts";
import { EXTEND_BY_MS, EXTEND_WITHIN_MS, POSTPONE_REQUEST_TTL_MS, PROPOSALS_PER_TEAM, TIME_STEP_MIN, middleTime } from "../saat/time.ts";
import { postponeAnsweredPayload, postponeRequestPayload } from "../saat/images.ts";
import { rightsOf, teamOf } from "../saat/view.ts";
import { DEMO_TEAMS, renderFakeScreenshot, saveDemoFile } from "./art.ts";
import { installDemoRecorder } from "./messages.ts";
import { demoActive, demoPlayers, demoTeamIds, getDemo, setDemoStatus } from "./state.ts";

/** Demo liginin paylaşımı gerçek 02:00 döngüsüne kaymasın: haftaları motor atar. */
const HOLD_UNTIL = "2099-01-01T00:00:00.000Z";
/** Hafta bittikten sonra sıradaki haftaya geçmeden önce beklenen boş adım (izleyenler sonucu görsün). */
const WEEK_PAUSE_TICKS = 3;
/** Art arda bu kadar hata olursa demo duraklar (Discord / izin sorunu). */
const MAX_ERRORS = 5;

let timer: NodeJS.Timeout | null = null;
let busy = false;
let tickNo = 0;
let errors = 0;
let waitTicks = 0;
let arenaCycle = 0;

// ---------------------------------------------------------------- Etiket bastırma

let originalMentions: MessageMentionOptions | undefined;
let captured = false;

/** Demo sürerken botun hiçbir mesajı kimseyi etiketlemez (discord.js varsayılanı: mesaj kendi ayarını vermezse bu kullanılır). */
export function applyMentionPolicy(ctx: AppContext, guildId: string): void {
  const options = ctx.client.options as { allowedMentions?: MessageMentionOptions };
  if (!captured) {
    originalMentions = options.allowedMentions;
    captured = true;
  }
  if (demoActive(ctx.db, guildId)) options.allowedMentions = { parse: [], repliedUser: false };
  else if (originalMentions) options.allowedMentions = originalMentions;
  else delete options.allowedMentions;
}

// ---------------------------------------------------------------- Döngü

export function startDemoLoop(ctx: AppContext, paceSec: number): void {
  stopDemoLoop();
  errors = 0;
  waitTicks = 0;
  timer = setInterval(() => void tick(ctx), paceSec * 1000);
  log.info("Demo döngüsü başladı", { paceSec });
}

export function stopDemoLoop(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

export function demoLoopRunning(): boolean {
  return timer !== null;
}

/** Açılışta: demo mesaj kaydı kurulur, etiket ayarı uygulanır; demo oynuyorsa kaldığı yerden sürer. */
export function resumeDemo(ctx: AppContext): void {
  const guildId = ctx.config.discordGuildId;
  installDemoRecorder(ctx);
  applyMentionPolicy(ctx, guildId);
  const demo = getDemo(ctx.db, guildId);
  if (demo?.status === "running") startDemoLoop(ctx, demo.paceSec);
}

async function guildOf(ctx: AppContext): Promise<Guild | null> {
  return ctx.client.guilds.cache.get(ctx.config.discordGuildId) ?? (await ctx.client.guilds.fetch(ctx.config.discordGuildId).catch(() => null));
}

/** Demo takımlarının oynadığı (aktif ya da bitmiş) lig. */
export function demoLeague(ctx: AppContext, guildId: string): League | null {
  const teams = demoTeamIds(ctx.db, guildId);
  if (teams.length === 0) return null;
  const row = ctx.db
    .prepare(`SELECT l.id FROM leagues l JOIN league_teams lt ON lt.league_id = l.id WHERE lt.team_application_id IN (${teams.map(() => "?").join(", ")}) AND l.status IN ('active', 'finished') ORDER BY l.id DESC LIMIT 1`)
    .get(...teams) as { id: number } | undefined;
  return row ? findLeagueById(ctx.db, row.id) : null;
}

/** Tek adım (döngü bunu çağırır; testler de doğrudan çağırabilir). */
export async function tick(ctx: AppContext): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const guild = await guildOf(ctx);
    if (!guild) return;
    const demo = getDemo(ctx.db, guild.id);
    if (!demo || demo.status !== "running") return stopDemoLoop();
    const league = demoLeague(ctx, guild.id);
    if (!league) {
      log.warn("Demo: aktif demo ligi yok; duraklatıldı");
      setDemoStatus(ctx.db, guild.id, "paused");
      return stopDemoLoop();
    }
    tickNo += 1;
    // Her iki adımdan biri Rush/Ranked'a; lig adımı yoksa da Rush/Ranked ilerler.
    if (!(tickNo % 2 === 0 && (await arenaStep(ctx, guild)))) {
      if (!(await leagueStep(ctx, guild, league))) await arenaStep(ctx, guild);
    }
    errors = 0;
  } catch (err) {
    errors += 1;
    log.error("Demo adımı hata verdi", { err, errors });
    if (errors >= MAX_ERRORS) {
      log.error("Demo art arda hata verdi; duraklatıldı");
      setDemoStatus(ctx.db, ctx.config.discordGuildId, "paused");
      stopDemoLoop();
    }
  } finally {
    busy = false;
  }
}

// ---------------------------------------------------------------- Rastgelelik (maça bağlı, yeniden başlatmada aynı kararlar)

function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const pick = <T>(items: readonly T[], r: () => number = Math.random): T => items[Math.floor(r() * items.length)]!;

/** Poisson örneklemi (gol sayısı). */
function poisson(lambda: number, r: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= r();
  } while (p > L);
  return k - 1;
}

/** Takım gücü (0.7–1.35): takım ID'sinden sabit; sıralama gerçekçi dağılsın. */
function strength(teamId: number): number {
  return 0.7 + rng(teamId * 97 + 13)() * 0.65;
}

interface MatchPlan {
  readonly firstTeam: "home" | "away";
  readonly firstTime: number;
  /** Cevap veren takım kaç kez karşı teklif yapar */
  readonly counters: number;
  readonly postpone: boolean;
  readonly acceptPostpone: boolean;
}

function planFor(m: Match, lastRound: number): MatchPlan {
  const r = rng(m.id * 7919 + m.playRound);
  const firstTeam = r() < 0.5 ? "home" : "away";
  const firstTime = 60 + Math.floor(r() * 13) * TIME_STEP_MIN; // 21:00 – 00:00
  const x = r();
  const counters = x < 0.12 ? 2 : x < 0.45 ? 1 : 0;
  const postpone = m.playRound === m.round && m.playRound <= lastRound - 2 && r() < 0.13;
  return { firstTeam, firstTime, counters, postpone, acceptPostpone: r() < 0.6 };
}

function captainOf(ctx: AppContext, teamId: number, which: "c1" | "c2" = "c1"): string {
  const roster = getRoster(ctx.db, teamId);
  return (roster.find((m) => m.role === which) ?? roster.find((m) => m.role !== "player") ?? roster[0])?.discordUserId ?? "0";
}

// ---------------------------------------------------------------- Lig

async function leagueStep(ctx: AppContext, guild: Guild, league: League): Promise<boolean> {
  if (league.status === "finished") return concludeDemo(ctx, guild, league);
  if (league.lastPostedRound === 0) return postNextWeek(ctx, guild, league);
  if (league.nextPostAt === null) return concludeSeason(ctx, guild, league);

  const round = league.lastPostedRound;
  const last = maxRound(ctx.db, league.id);
  const matches = listMatchesPlayedIn(ctx.db, league.id, round);

  // 1) Saat ayarlama: açık maçlarda sıradaki hamle (maçlar karışık sırayla ilerler)
  const open = matches
    .map((m) => ({ m, s: findScheduling(ctx.db, m.id) }))
    .filter((x): x is { m: Match; s: MatchScheduling } => x.m.status === "scheduled" && x.s?.status === "open");
  if (open.length > 0) {
    const { m, s } = pick(open);
    await scheduleStep(ctx, guild, m, s, last);
    return true;
  }

  // 2) Maçlar oynanır: önce bekleyen bildirimler ilerler, sonra saat sırasıyla yeni sonuçlar
  const pending = matches.map((m) => findReportByMatch(ctx.db, m.id)).filter((r): r is MatchReport => r?.status === "pending" && r.round === round);
  if (pending.length > 0) {
    await advanceReport(ctx, guild, pending[0]!);
    return true;
  }
  const toPlay = matches
    .map((m) => ({ m, s: findScheduling(ctx.db, m.id) }))
    .filter((x) => x.m.status === "scheduled" && (x.s?.status === "agreed" || x.s?.status === "auto") && !findReportByMatch(ctx.db, x.m.id))
    .sort((a, b) => (a.s?.timeMin ?? 0) - (b.s?.timeMin ?? 0));
  if (toPlay[0]) {
    await createDemoReport(ctx, guild, league, toPlay[0].m);
    return true;
  }

  // 3) Hafta bitti: kısa bekleme, sonra sıradaki hafta (son haftadan sonra final puan durumu)
  if (waitTicks++ < WEEK_PAUSE_TICKS) return false;
  return postNextWeek(ctx, guild, league);
}

async function postNextWeek(ctx: AppContext, guild: Guild, league: League): Promise<boolean> {
  const before = league.lastPostedRound;
  postNow(ctx.db, league.id);
  await runDuePosts(ctx);
  const fresh = findLeagueById(ctx.db, league.id)!;
  if (fresh.lastPostedRound === before && fresh.nextPostAt !== null) {
    log.info("Demo: hafta henüz atılmadı (döngü meşgul olabilir); sonraki adımda tekrar", { leagueId: league.id });
    return true;
  }
  waitTicks = 0;
  // Gerçek 02:00 döngüsü bu ligi atmasın; saat ayarlama süresi demo boyunca dolmasın.
  ctx.db.prepare("UPDATE leagues SET next_post_at = ? WHERE id = ? AND next_post_at IS NOT NULL").run(HOLD_UNTIL, league.id);
  ctx.db.prepare("UPDATE match_scheduling SET deadline_at = ? WHERE league_id = ? AND status = 'open'").run(new Date(Date.now() + 20 * 3600_000).toISOString(), league.id);
  log.info("Demo: hafta paylaşıldı", { leagueId: league.id, round: fresh.lastPostedRound, final: fresh.nextPostAt === null });
  if (before > 0) await postWeeklyProfiles(ctx, guild, fresh, before);
  return true;
}

/** Duraklatınca lig normal takvime döner (sıradaki 02:00); tekrar Oynat'ta motor yine tutar. */
export function releaseLeague(ctx: AppContext, guildId: string): void {
  const league = demoLeague(ctx, guildId);
  if (!league || league.status !== "active") return;
  const next = new Date();
  const tr = new Date(next.getTime() + 3 * 3600_000);
  const at = Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), tr.getUTCDate() + (tr.getUTCHours() >= 2 ? 1 : 0), 2, 0, 0) - 3 * 3600_000;
  ctx.db.prepare("UPDATE leagues SET next_post_at = ? WHERE id = ? AND next_post_at = ?").run(new Date(at).toISOString(), league.id, HOLD_UNTIL);
}

async function propose(ctx: AppContext, guild: Guild, matchId: number, teamId: number, timeMin: number): Promise<void> {
  const prev = loadMatchView(ctx, matchId)!;
  const result = addProposal(ctx.db, matchId, teamId, timeMin, captainOf(ctx, teamId), { perTeam: PROPOSALS_PER_TEAM, now: new Date(), extendWithinMs: EXTEND_WITHIN_MS, extendByMs: EXTEND_BY_MS });
  const view = loadMatchView(ctx, matchId)!;
  if (result.exhausted) {
    const first = (id: number) => view.proposals.find((p) => p.teamId === id)!.timeMin;
    await applyAuto(ctx, guild, matchId, middleTime(first(view.match.homeTeamId), first(view.match.awayTeamId)));
    return;
  }
  await sendProposalMessage(ctx, guild, prev, view, result.proposal, result.extendedTo);
}

async function scheduleStep(ctx: AppContext, guild: Guild, m: Match, s: MatchScheduling, lastRound: number): Promise<void> {
  const v = loadMatchView(ctx, m.id)!;
  const plan = planFor(m, lastRound);
  const other = (teamId: number) => (teamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId);

  // Bekleyen erteleme talebine rakip cevap verir.
  if (s.postponeRequestedBy !== null) {
    const requester = teamOf(v, s.postponeRequestedBy);
    const responder = other(requester.id);
    if (plan.acceptPostpone && resolveMutualPostpone(ctx.db, m.id, captainOf(ctx, responder))) {
      const fresh = loadMatchView(ctx, m.id)!;
      await postDailyMatch(ctx, guild, fresh, { kind: "postponed", byTeamName: "iki takım (karşılıklı)" });
      await closeProposalMessage(ctx, guild, fresh);
      await sendToMatch(ctx, guild, fresh, await postponeAnsweredPayload(ctx, fresh, requester.id, true));
      await finishMatchThread(ctx, guild, m.id);
      return;
    }
    await sendToMatch(ctx, guild, v, await postponeAnsweredPayload(ctx, v, requester.id, false));
    await applyUnilateralPostpone(ctx, guild, m.id, requester.id, s.postponeRequestedUser ?? captainOf(ctx, requester.id), "rakip reddetti");
    return;
  }

  const proposals = v.proposals;
  if (proposals.length === 0) {
    await propose(ctx, guild, m.id, plan.firstTeam === "home" ? m.homeTeamId : m.awayTeamId, plan.firstTime);
    return;
  }
  const lastP = proposals.at(-1)!;
  const responder = other(lastP.teamId);
  const mine = proposals.filter((p) => p.teamId === responder).length;

  if (plan.postpone && mine === 0 && v.canPostpone && rightsOf(v, responder).postponeUsed < POSTPONE_RIGHTS_PER_HALF) {
    const now = new Date();
    if (requestPostpone(ctx.db, m.id, responder, captainOf(ctx, responder), now)) {
      const fresh = loadMatchView(ctx, m.id)!;
      await sendToMatch(ctx, guild, fresh, await postponeRequestPayload(ctx, fresh, responder, new Date(now.getTime() + POSTPONE_REQUEST_TTL_MS)));
      return;
    }
  }
  if (mine < plan.counters && mine < PROPOSALS_PER_TEAM) {
    const shift = pick([-45, -30, 30, 45, 60], rng(lastP.id));
    const t = Math.min(300, Math.max(0, lastP.timeMin + shift));
    await propose(ctx, guild, m.id, responder, t);
    return;
  }
  const accepted = acceptProposal(ctx.db, m.id, lastP.id, responder, captainOf(ctx, responder, "c2"));
  const fresh = loadMatchView(ctx, m.id)!;
  await postDailyMatch(ctx, guild, fresh, { kind: "time", timeMin: accepted.timeMin, auto: false });
  await closeProposalMessage(ctx, guild, fresh);
}

/** Sonuç bildirimi: skor (takım gücüne göre), iki yarı ekran görüntüsü, onay kanalına kart. */
async function createDemoReport(ctx: AppContext, guild: Guild, league: League, m: Match): Promise<void> {
  const r = rng(m.id * 104729 + 7);
  const sh = strength(m.homeTeamId);
  const sa = strength(m.awayTeamId);
  const home = Math.min(9, poisson(2.3 * (sh / sa) * 1.05, r));
  const away = Math.min(9, poisson(2.3 * (sa / sh), r));
  const split = (g: number) => {
    let first = 0;
    for (let i = 0; i < g; i++) if (r() < 0.45) first += 1;
    return first;
  };
  const h1 = split(home);
  const a1 = split(away);
  const homeApp = findApplicationById(ctx.db, m.homeTeamId)!;
  const awayApp = findApplicationById(ctx.db, m.awayTeamId)!;
  const color = (name: string) => DEMO_TEAMS.find((t) => t.name === name)?.primary;
  const shot = (label: string, hs: number, as: number) =>
    renderFakeScreenshot({ home: homeApp.name, away: awayApp.name, homeScore: hs, awayScore: as, label, ...(color(homeApp.name) ? { homeColor: color(homeApp.name)! } : {}), ...(color(awayApp.name) ? { awayColor: color(awayApp.name)! } : {}) });
  const media = [
    { kind: "half1" as const, path: saveDemoFile(ctx.config.dataDir, `results/${m.id}`, `half1-demo.png`, shot("1. YARI", h1, a1)) },
    { kind: "half2" as const, path: saveDemoFile(ctx.config.dataDir, `results/${m.id}`, `half2-demo.png`, shot("MAÇ SONU", home, away)) },
  ];
  const reporterTeam = home >= away ? m.homeTeamId : m.awayTeamId;
  const report = createReport(ctx.db, {
    matchId: m.id, leagueId: league.id, round: m.playRound, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId,
    homeScore: home, awayScore: away, reportedBy: captainOf(ctx, reporterTeam), reporterTeamId: reporterTeam, media, interruption: "none",
  });
  await postReview(ctx, guild, report, league);
}

const GOAL_WEIGHT = { fw: 5, os: 3, def: 1.4, gk: 0.15 } as const;
const ASSIST_WEIGHT = { fw: 3, os: 4, def: 2, gk: 0.6 } as const;

function weighted<T>(items: readonly T[], w: (t: T) => number, r: () => number): T {
  const total = items.reduce((s, t) => s + w(t), 0);
  let x = r() * total;
  for (const t of items) {
    x -= w(t);
    if (x <= 0) return t;
  }
  return items[items.length - 1]!;
}

/** Kaptanın "istatistik gir → Tamam" adımı: goller (ara sıra KK), asistler, gol yemediyse kaleciye CS. */
function writeStats(ctx: AppContext, report: MatchReport, teamId: number): void {
  const r = rng(report.id * 31 + teamId);
  const scored = teamId === report.homeTeamId ? report.homeScore : report.awayScore;
  const conceded = teamId === report.homeTeamId ? report.awayScore : report.homeScore;
  const squad = getRoster(ctx.db, teamId).map((e) => ({ id: e.playerId, pos: findById(ctx.db, e.playerId)?.position ?? "fw" }));
  if (squad.length === 0) return;
  const line = new Map<number, { g: number; a: number; cs: number }>();
  const add = (id: number, k: "g" | "a" | "cs") => {
    const cur = line.get(id) ?? { g: 0, a: 0, cs: 0 };
    line.set(id, { ...cur, [k]: cur[k] + 1 });
  };
  const own = scored > 0 && r() < 0.1 ? 1 : 0; // KK: skor − girilen gol
  for (let i = 0; i < scored - own; i++) {
    const scorer = weighted(squad, (p) => GOAL_WEIGHT[p.pos], r);
    add(scorer.id, "g");
    if (r() < 0.7) add(weighted(squad.filter((p) => p.id !== scorer.id), (p) => ASSIST_WEIGHT[p.pos], r).id, "a");
  }
  if (conceded === 0) add((squad.find((p) => p.pos === "gk") ?? squad[0]!).id, "cs");
  for (const [id, s] of line) upsertStat(ctx.db, report.id, teamId, id, s.g, s.a, s.cs);
}

async function advanceReport(ctx: AppContext, guild: Guild, report: MatchReport): Promise<void> {
  const opponent = report.reporterTeamId === report.homeTeamId ? report.awayTeamId : report.homeTeamId;
  const states = listReportTeams(ctx.db, report.id);
  const submitted = (teamId: number) => states.some((t) => t.teamId === teamId && t.submittedAt);
  if (!submitted(report.reporterTeamId)) {
    writeStats(ctx, report, report.reporterTeamId);
    markStatsSubmitted(ctx.db, report.id, report.reporterTeamId, captainOf(ctx, report.reporterTeamId));
  } else if (report.opponentConfirm === null) {
    setOpponentConfirm(ctx.db, report.id, captainOf(ctx, opponent), "confirmed", null);
  } else if (!submitted(opponent)) {
    writeStats(ctx, report, opponent);
    markStatsSubmitted(ctx.db, report.id, opponent, captainOf(ctx, opponent, "c2"));
  } else {
    if (!approveReport(ctx.db, report.id, ctx.client.user?.id ?? "demo")) return;
    await publishApproval(ctx, guild, report.id);
    return;
  }
  await refreshReviewCard(ctx, guild, report.id);
}

// ---------------------------------------------------------------- Sezon sonu

async function concludeSeason(ctx: AppContext, guild: Guild, league: League): Promise<boolean> {
  const blockers = closeBlockers(ctx.db, league);
  if (blockers.length > 0) {
    log.warn("Demo: lig kapatılamıyor", { leagueId: league.id, blockers });
    return false;
  }
  if (waitTicks++ < WEEK_PAUSE_TICKS) return false;
  const rounds = maxRound(ctx.db, league.id);
  const archive = archiveLeague(ctx.db, league, rounds);
  if (!archive) return false;
  log.info("Demo: sezon kapandı", { leagueId: league.id, champion: archive.championName });
  await postSeasonSummary(ctx, guild, findLeagueById(ctx.db, league.id)!, archive, rounds);
  // Sezonun kapanış profilleri: şampiyon takım + gol kralı
  const channel = getDemo(ctx.db, guild.id)?.profileChannelId ?? null;
  if (archive.championTeamId !== null) await sendProfile(ctx, guild, channel, `🏆 **Şampiyon** · ${archive.championName}`, await teamProfilePayload(ctx.db, ctx.config.dataDir, archive.championTeamId));
  const top = leagueTotals(ctx.db, league.id).sort((a, b) => b.goals - a.goals)[0];
  if (top) await sendProfile(ctx, guild, channel, `👑 **Gol kralı** · ${top.gameName} (${top.teamName})`, await playerProfilePayload(ctx.db, ctx.config.dataDir, top.playerId, getCurrentSeason(ctx.db, guild.id)));
  return true;
}

async function concludeDemo(ctx: AppContext, guild: Guild, league: League): Promise<boolean> {
  // Arşivden sonra Rush/Ranked'ta yarım kalan maç varsa bitsin; sonra demo tamamlanır.
  if (await arenaStep(ctx, guild, { finishOnly: true })) return true;
  setDemoStatus(ctx.db, guild.id, "finished");
  stopDemoLoop();
  applyMentionPolicy(ctx, guild.id);
  log.info("Demo tamamlandı", { leagueId: league.id });
  return true;
}

// ---------------------------------------------------------------- Profil paylaşımları

async function sendProfile(ctx: AppContext, guild: Guild, channelId: string | null, content: string, payload: Pick<MessageCreateOptions, "embeds" | "files"> | null): Promise<void> {
  if (!channelId || !payload) return;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (channel?.isTextBased() && channel.isSendable()) await channel.send({ content, ...payload });
  } catch (err) {
    log.warn("Demo: profil paylaşılamadı", { err, channelId });
  }
}

/** Hafta sonu: haftanın oyuncusunun profili, sıradaki takımın profili, ara ara Rush / Ranked liderinin kartı. */
async function postWeeklyProfiles(ctx: AppContext, guild: Guild, league: League, round: number): Promise<void> {
  const channel = getDemo(ctx.db, guild.id)?.profileChannelId ?? null;
  if (!channel) return;
  const season = getCurrentSeason(ctx.db, guild.id);
  const mvp = playerOfWeek(roundTotals(ctx.db, league.id, round));
  if (mvp) await sendProfile(ctx, guild, channel, `⭐ **${round}. haftanın oyuncusu** · ${mvp.gameName} (${mvp.teamName})`, await playerProfilePayload(ctx.db, ctx.config.dataDir, mvp.playerId, season));
  const teams = getLeagueTeamIds(ctx.db, league.id);
  const team = teams[(round - 1) % teams.length];
  if (team !== undefined) await sendProfile(ctx, guild, channel, `🛡️ **Takım profili** · ${findApplicationById(ctx.db, team)?.name ?? ""}`, await teamProfilePayload(ctx.db, ctx.config.dataDir, team));
  if (round % 3 === 0) {
    const system = round % 6 === 0 ? "ranked" : "elo";
    const mode: EloMode = system === "elo" ? "rush" : pick(["r2v2", "r3v3"] as const);
    const top = leaderboard(ctx.db, mode, 1)[0];
    if (top) await sendProfile(ctx, guild, channel, system === "elo" ? `⚡ **ELO lideri** · ${top.gameName}` : `🎯 **Puan lideri (Ranked kartı)** · ${top.gameName}`, await profilePayload(ctx, profileView(ctx, system, top.playerId)));
  }
}

// ---------------------------------------------------------------- Rush / Ranked

const ARENA_ORDER: ReadonlyArray<"rush" | EloMode> = ["rush", "r2v2", "r3v3", "r4v4", "rush", "r3v3", "r2v2", "r4v4"];

function demoPlayerIds(ctx: AppContext, guildId: string): number[] {
  return demoPlayers(ctx.db, guildId).map((p) => p.playerId);
}

/** Kuyruğa / lobiye girebilecek demo oyuncuları (açık maçı, kuyruğu, lobisi, yasağı olmayan). */
function freePlayers(ctx: AppContext, guildId: string): number[] {
  const inQueue = new Set(ctx.db.prepare("SELECT player_id FROM elo_queue").all().map((r) => (r as { player_id: number }).player_id));
  return demoPlayerIds(ctx, guildId).filter((id) => !inQueue.has(id) && !openMatchOf(ctx.db, id) && !activePartyOf(ctx.db, id) && !banUntil(ctx.db, id, "elo") && !banUntil(ctx.db, id, "ranked"));
}

function shuffled<T>(items: readonly T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Demo oyuncularının açık (sonuçlanmamış) ELO/Ranked maçı. */
function openDemoMatch(ctx: AppContext, guildId: string): EloMatch | null {
  for (const id of demoPlayerIds(ctx, guildId)) {
    const m = openMatchOf(ctx.db, id);
    if (m) return m;
  }
  return null;
}

async function arenaStep(ctx: AppContext, guild: Guild, o: { finishOnly?: boolean } = {}): Promise<boolean> {
  const settings = getGuildSettings(ctx.db, guild.id);
  const rushOn = Boolean(settings.eloQueueChannelId && settings.eloMatchChannelId);
  const rankedOn = Boolean(settings.rankedChannelId && settings.rankedMatchChannelId);
  const scrimOn = Boolean(settings.scrimChannelId);
  // ELO ve Ranked bu sezon kapalı (2026-10-08): demo arena adımı (Rush kuyruğu, eski 4v4 lobileri) yapılmaz.
  if (!ELO_RANKED_ACTIVE || (!rushOn && !rankedOn && !scrimOn)) return false;

  // 1) Açık maç: sonuç bildirilir → rakipler onaylar → kesinleşir
  const m = openDemoMatch(ctx, guild.id);
  if (m) {
    if (m.status === "open") {
      if (!o.finishOnly && Date.now() - new Date(m.createdAt).getTime() < 15_000) return false; // maç oynansın
      const players = matchPlayers(ctx.db, m.id);
      const avg = (team: "red" | "blue") => {
        const t = players.filter((p) => p.team === team);
        return t.reduce((s, p) => s + p.ratingBefore, 0) / Math.max(1, t.length);
      };
      const redWins = Math.random() < 1 / (1 + 10 ** ((avg("blue") - avg("red")) / 400));
      const win = 2 + Math.floor(Math.random() * 4);
      const lose = Math.floor(Math.random() * win);
      const [red, blue] = redWins ? [win, lose] : [lose, win];
      const reporter = pick(players.filter((p) => p.team === (redWins ? "red" : "blue")));
      const label = m.mode === "rush" ? "RUSH" : MODES[m.mode].label.toLocaleUpperCase("tr-TR");
      const path = saveDemoFile(ctx.config.dataDir, "elo", `${m.id}-demo.png`, renderFakeScreenshot({ home: "KIRMIZI", away: "MAVİ", homeScore: red, awayScore: blue, label, awayColor: "#1f6fe0" }));
      reportEloMatch(ctx.db, m.id, reporter.playerId, red, blue, path);
      await postReportCard(ctx, guild, m.id);
      return true;
    }
    if (m.status === "reported") {
      const players = matchPlayers(ctx.db, m.id);
      const reporterTeam = players.find((p) => p.playerId === m.reportedBy)?.team;
      const voter = players.find((p) => p.team !== reporterTeam && p.vote === null);
      if (voter) voteEloMatch(ctx.db, m.id, voter.playerId, "confirm");
      if (shouldAutoFinalize(m, matchPlayers(ctx.db, m.id), new Date())) await finalizeAndAnnounce(ctx, guild, m.id, null);
      else await refreshReportCard(ctx, guild, m.id);
      return true;
    }
  }
  if (o.finishOnly) return false;

  // 2) Açık lobiler: davetliler kabul eder → eşleşme aranır → rakip lobi kurulur → eşleşir
  const ids = demoPlayerIds(ctx, guild.id);
  const parties = [...new Set(ids.map((id) => activePartyOf(ctx.db, id)).filter((p) => p !== null).map((p) => p!.id))].map((id) => findParty(ctx.db, id)!);
  const openParty = parties.find((p) => p.status === "open");
  if (openParty) {
    const waiting = partyMembers(ctx.db, openParty.id).find((mm) => !mm.accepted);
    if (waiting) acceptParty(ctx.db, openParty.id, waiting.playerId);
    else startSearching(ctx.db, openParty.id);
    await refreshLobbyCard(ctx, guild, openParty.id);
    return true;
  }
  const searching = parties.find((p) => p.status === "searching");
  if (searching) {
    // İki lobi arıyorsa eşleşme denenir (aralık dakikada genişler; olmazsa bekler), tek lobi varsa rakip lobi kurulur.
    if (searchingParties(ctx.db, searching.mode).length >= 2) return (await tryMatchParties(ctx, guild, searching.mode)) !== null;
    return createLobby(ctx, guild, searching.mode);
  }

  // 3) Rush kuyruğu dolarken
  const rushQueue = listQueue(ctx.db, "rush");
  const demoInRush = rushQueue.filter((q) => ids.includes(q.playerId));
  if (rushOn && demoInRush.length > 0) return joinRush(ctx, guild);

  // 4) Sıradaki etkinlik: Rush ya da bir Ranked lobisi
  for (let i = 0; i < ARENA_ORDER.length; i++) {
    const next = ARENA_ORDER[arenaCycle % ARENA_ORDER.length]!;
    arenaCycle += 1;
    if (next === "rush" && rushOn) return joinRush(ctx, guild);
    if (next !== "rush" && (MODES[next].scrim ? scrimOn : rankedOn)) return createLobby(ctx, guild, next);
  }
  return false;
}

async function joinRush(ctx: AppContext, guild: Guild): Promise<boolean> {
  const queue = listQueue(ctx.db, "rush");
  const gks = queue.filter((q) => q.position === "gk").length;
  const fws = queue.length - gks;
  const free = shuffled(freePlayers(ctx, guild.id));
  const isGk = (id: number) => findById(ctx.db, id)?.position === "gk";
  const wantGk = gks < RUSH_GOALKEEPERS && (fws >= RUSH_SIZE - RUSH_GOALKEEPERS || Math.random() < 0.3);
  const candidate = wantGk ? (free.find(isGk) ?? free[0]) : fws < RUSH_SIZE - RUSH_GOALKEEPERS ? (free.find((id) => !isGk(id)) ?? free[0]) : undefined;
  if (candidate === undefined) return false;
  const asGk = wantGk || (gks < RUSH_GOALKEEPERS && fws >= RUSH_SIZE - RUSH_GOALKEEPERS);
  joinRushQueue(ctx.db, candidate, asGk ? "gk" : "fw");
  await refreshRushQueue(ctx, guild);
  await tryStartRush(ctx, guild);
  return true;
}

async function createLobby(ctx: AppContext, guild: Guild, mode: EloMode): Promise<boolean> {
  const size = MODES[mode].teamSize;
  const free = shuffled(freePlayers(ctx, guild.id));
  if (free.length < size) return false;
  // Rakip lobi, ilk lobinin puan ortalamasına yakın oyunculardan kurulsun (eşleşme aralığına girsin).
  const team = free.slice(0, size).sort((a, b) => getRating(ctx.db, b, mode).rating - getRating(ctx.db, a, mode).rating);
  const [leader, ...invited] = team;
  const party = createParty(ctx.db, mode, size, leader!, invited);
  const posted = await postLobbyCard(ctx, guild, party);
  if (posted.messageId) setPartyMessage(ctx.db, party.id, posted.messageId);
  if (size === 1) {
    startSearching(ctx.db, party.id);
    await refreshLobbyCard(ctx, guild, party.id);
  }
  return true;
}
