// Günlük paylaşım döngüsü (Mamoball'da 1 hafta = 1 gün). Her dakika: sırası gelen (next_post_at geçmiş) aktif ligler için
// sıradaki haftanın fikstürü ve güncel puan durumu atılır. Durum veritabanındadır (next_post_at, last_posted_round);
// bot kapalıyken kaçan paylaşım açılışta hemen yapılır, birden fazla hafta kaçmışsa sırayla (dakikada bir) telafi edilir.
// Aynı döngü saat ayarlama sürelerini de işler (20:00 / 20:30: cevapsız → hükmen, iki teklif → ortası).
// Bu otomatik bir işlemdir; log kanalına düşmez, yalnızca dosya loguna yazılır.

import type { Guild } from "discord.js";
import { findLeagueById, forfeitDueMatches, listLeaguesDueForPost, markPosted, type League } from "../db/leagues.ts";
import { listMatches, listMatchesPlayedIn, maxRound } from "../db/matches.ts";
import { applyResultDeadline } from "../db/reports.ts";
import { findScheduling, listProposals, openScheduling, type MatchScheduling } from "../db/scheduling.ts";
import { getGuildSettings } from "../db/settings.ts";
import { postKings } from "../istatistik/post.ts";
import { checkForfeitAlerts } from "./alerts.ts";
import { refreshLiveStandings } from "./live.ts";
import { postScheduleStart, settleDueScheduling, settleOpenForRound } from "../saat/flow.ts";
import { runEloTicks } from "../elo/flow.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import { runHzTicks } from "../hazirlik/flow.ts";
import { archiveRoundThreads, openMatchThreads } from "../saat/thread.ts";
import { scheduleDeadline } from "../saat/time.ts";
import { postResultMessage } from "../mac/post.ts";
import { postCupRound } from "../kupa/post.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { postStandings, postWeek } from "./post.ts";
import { nextPeriod } from "./schedule.ts";
import { FORFEIT_SCORE } from "./validation.ts";

const TICK_MS = 60_000;
/** Gönderim başarısızsa (kanal silinmiş, izin yok) bu kadar sonra tekrar denenir; hafta atlanmaz. */
const RETRY_MS = 60 * 60 * 1000;

let timer: NodeJS.Timeout | null = null;
let running = false;

export interface WeeklyPlan {
  /** Atılacak hafta; null → tüm haftalar atılmış, son puan durumu ile döngü biter. */
  readonly round: number | null;
  /** Puan durumu başlığındaki "oynanan hafta" sayısı. */
  readonly playedRounds: number;
}

/** Sıradaki paylaşım ne olacak? (saf) */
export function planWeeklyPost(lastPostedRound: number, lastRound: number): WeeklyPlan {
  const round = lastPostedRound + 1;
  if (lastRound === 0 || round > lastRound) return { round: null, playedRounds: lastRound };
  return { round, playedRounds: round - 1 };
}

export function startScheduler(ctx: AppContext): void {
  if (timer) throw new Error("Paylaşım döngüsü zaten çalışıyor (çift başlatma engellendi)");
  timer = setInterval(() => void runDuePosts(ctx), TICK_MS);
  log.info("Günlük paylaşım döngüsü başladı (1 hafta = 1 gün, 02:00 TR)", { tickSeconds: TICK_MS / 1000 });
  void runDuePosts(ctx); // açılışta kaçanları telafi et
}

/** Bildirilmeyen maçın sonuç notu: saat ayarlamasında hiç teklif yapılmadıysa "Saat önerisi yapılmadı", yoksa "Sonuç bildirilmedi". (saf) */
export function unreportedNote(scheduling: Pick<MatchScheduling, "status"> | null, proposalCount: number): string {
  return scheduling?.status === "expired" && proposalCount === 0 ? "Saat önerisi yapılmadı" : "Sonuç bildirilmedi";
}

/** Otomatik kararlaşan (hükmen / süre sonu 0-0) maçları sonuç kanalına yazar; `wasScheduled` içinden artık scheduled olmayanlar. */
async function announceDecided(ctx: AppContext, guild: Guild, leagueId: number, playRound: number, wasScheduled: ReadonlySet<number>, note: string | "unreported"): Promise<void> {
  const resultsChannelId = findLeagueById(ctx.db, leagueId)?.resultsChannelId ?? null;
  for (const m of listMatchesPlayedIn(ctx.db, leagueId, playRound)) {
    if (!wasScheduled.has(m.id) || m.status === "scheduled" || m.homeScore === null || m.awayScore === null) continue;
    const text = note === "unreported" ? unreportedNote(findScheduling(ctx.db, m.id), listProposals(ctx.db, m.id).length) : note;
    const r = await postResultMessage(ctx, guild, resultsChannelId, { leagueId: m.leagueId, round: m.round, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, stats: [], note: text });
    if (r.warning) log.warn("Otomatik sonuç yayınlanamadı", { leagueId, matchId: m.id, warning: r.warning });
  }
}

/** Krallık görselleri: hata haftalık paylaşımı durdurmaz. */
async function postKingsSafely(ctx: AppContext, guild: Guild, league: League, playedRound: number): Promise<void> {
  try {
    const warnings = await postKings(ctx, guild, league, playedRound);
    if (warnings.length > 0) log.warn("Krallık paylaşımı uyarıları", { leagueId: league.id, playedRound, warnings });
  } catch (err) {
    log.error("Krallık paylaşımı hatası", { err, leagueId: league.id, playedRound });
  }
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

export async function runDuePosts(ctx: AppContext, now = new Date()): Promise<void> {
  if (running) return; // önceki tur hâlâ sürüyorsa üst üste binme
  running = true;
  try {
    await settleDueScheduling(ctx, now);
    for (const league of listLeaguesDueForPost(ctx.db, now)) {
      await postDue(ctx, league, now);
    }
    // ELO: itirazsız bildirimler kesinleşir, hareketsiz kuyruk düşer, ranked lobileri eşleşir (bu sezon kapalı).
    // Hazırlık Maçı: süresi dolan aramalar düşer, eski maç konuları kapanır.
    const guild = ctx.client.guilds.cache.get(ctx.config.discordGuildId) ?? (await ctx.client.guilds.fetch(ctx.config.discordGuildId).catch(() => null));
    if (guild && ELO_RANKED_ACTIVE) await runEloTicks(ctx, guild, now).catch((err: unknown) => log.error("ELO döngüsü hatası", { err }));
    if (guild) await runHzTicks(ctx, guild, now).catch((err: unknown) => log.error("Hazırlık maçı döngüsü hatası", { err }));
  } catch (err) {
    log.error("Paylaşım döngüsü hatası", { err });
  } finally {
    running = false;
  }
}

async function postDue(ctx: AppContext, league: League, now: Date): Promise<void> {
  const guild: Guild | null = ctx.client.guilds.cache.get(league.guildId) ?? (await ctx.client.guilds.fetch(league.guildId).catch(() => null));
  if (!guild) {
    log.warn("Paylaşım: sunucu bulunamadı, 1 saat sonra tekrar", { leagueId: league.id });
    markPosted(ctx.db, league.id, league.lastPostedRound, new Date(now.getTime() + RETRY_MS));
    return;
  }

  const plan = planWeeklyPost(league.lastPostedRound, maxRound(ctx.db, league.id));
  const scheduled = league.nextPostAt ? new Date(league.nextPostAt) : now;

  // Süre sonu (01:59): önce hâlâ açık saat ayarlamaları karara bağla (cevapsız → hükmen), sonra bu hafta oynanacak
  // (ertelenip kayanlar dahil) sonucu bildirilmemiş maçlar 0-0 biter; bekleyen bildirimler onayı bekler.
  if (league.lastPostedRound > 0) {
    await settleOpenForRound(ctx, guild, league.id, league.lastPostedRound);
    await archiveRoundThreads(ctx, guild, league.id, league.lastPostedRound);
    const before = new Set(listMatchesPlayedIn(ctx.db, league.id, league.lastPostedRound).filter((m) => m.status === "scheduled").map((m) => m.id));
    const drawn = applyResultDeadline(ctx.db, league.id, league.lastPostedRound);
    if (drawn > 0) {
      log.info("Sonucu bildirilmeyen maçlar 0-0 (puansız) yazıldı", { leagueId: league.id, round: league.lastPostedRound, drawn });
      await announceDecided(ctx, guild, league.id, league.lastPostedRound, before, "unreported");
      for (const m of listMatchesPlayedIn(ctx.db, league.id, league.lastPostedRound)) {
        if (before.has(m.id) && m.unreported) await checkForfeitAlerts(ctx, guild, m.id, [m.homeTeamId, m.awayTeamId]);
      }
    }
  }

  if (plan.round === null && league.cupId !== null) {
    // Kupa: grup aşaması ya da tur bitti; yetkili sonraki turu açınca (kupa kartı) paylaşım kaldığı yerden sürer.
    markPosted(ctx.db, league.id, league.lastPostedRound, null);
    await refreshLiveStandings(ctx, guild, league.id);
    log.info("Kupa günleri bitti; sıradaki tur yetkili tarafından açılınca devam eder", { leagueId: league.id, cupId: league.cupId });
    return;
  }

  if (plan.round === null) {
    const w = await postStandings(guild, ctx, league, plan.playedRounds);
    if (w) {
      log.warn("Son puan durumu gönderilemedi, 1 saat sonra tekrar", { leagueId: league.id, warning: w });
      markPosted(ctx.db, league.id, league.lastPostedRound, new Date(now.getTime() + RETRY_MS));
      return;
    }
    markPosted(ctx.db, league.id, league.lastPostedRound, null);
    log.info("Lig fikstürü tamamlandı; paylaşım döngüsü bitti", { leagueId: league.id });
    await postKingsSafely(ctx, guild, league, league.lastPostedRound);
    return;
  }

  // Kapalı (yerine takım gelmemiş) takımların bu haftaki maçları hükmen; paylaşımdan önce ki tablo doğru olsun.
  const beforeForfeit = new Set(listMatches(ctx.db, league.id, plan.round).filter((m) => m.status === "scheduled").map((m) => m.id));
  const forfeited = forfeitDueMatches(ctx.db, league.id, plan.round, FORFEIT_SCORE);
  if (forfeited > 0) {
    log.info("Kapalı takım maçları hükmen yazıldı", { leagueId: league.id, round: plan.round, forfeited });
    await announceDecided(ctx, guild, league.id, plan.round, beforeForfeit, "Hükmen");
  }

  // Kupa: günün maçları fikstür kanalına; tablo/ağaç canlı mesajda (refreshLiveStandings → kupa).
  const isCup = league.cupId !== null;
  const w1 = isCup ? await postCupRound(ctx, guild, league, plan.round) : await postWeek(guild, ctx, league, plan.round, scheduled);
  const w2 = isCup ? null : await postStandings(guild, ctx, league, plan.playedRounds);
  if (w1 && (w2 || isCup)) {
    log.warn("Paylaşım gönderilemedi, 1 saat sonra tekrar", { leagueId: league.id, round: plan.round, w1, w2 });
    markPosted(ctx.db, league.id, league.lastPostedRound, new Date(now.getTime() + RETRY_MS));
    return;
  }
  if (w1 || w2) log.warn("Paylaşım kısmen gönderildi", { leagueId: league.id, round: plan.round, w1, w2 });

  // Kadans takvime bağlı (now'a değil): telafi paylaşımı sonraki günü kaydırmaz.
  markPosted(ctx.db, league.id, plan.round, nextPeriod(scheduled));

  // Krallık: biten haftanın (ve sezonun) istatistik görselleri fikstürle birlikte.
  if (league.lastPostedRound > 0) await postKingsSafely(ctx, guild, league, league.lastPostedRound);
  // Canlı puan tablosu yeni haftayı göstersin.
  await refreshLiveStandings(ctx, guild, league.id);

  // Saat ayarlama: bu hafta oynanacak maçlar (ertelenenler dahil) açılır; süre paylaşım gününün 20:00'si (TR).
  if (!w1) {
    const deadline = scheduleDeadline(now, nextPeriod(scheduled));
    const opened = openScheduling(ctx.db, league.id, plan.round, deadline);
    const w3 = await postScheduleStart(ctx, guild, league, plan.round, deadline);
    if (w3) log.warn("Saat ayarlama mesajı gönderilemedi", { leagueId: league.id, round: plan.round, warning: w3 });
    await openMatchThreads(ctx, guild, league.id, plan.round);
    log.info("Saat ayarlama açıldı", { leagueId: league.id, round: plan.round, matches: opened.length, deadline: deadline.toISOString() });
  }
  log.info("Haftanın fikstürü ve puan durumu paylaşıldı", { leagueId: league.id, round: plan.round, next: nextPeriod(scheduled).toISOString() });
}
