// Günlük paylaşım döngüsü (Mamoball'da 1 hafta = 1 gün). Her dakika: sırası gelen (next_post_at geçmiş) aktif ligler için
// sıradaki haftanın fikstürü ve güncel puan durumu atılır. Durum veritabanındadır (next_post_at, last_posted_round);
// bot kapalıyken kaçan paylaşım açılışta hemen yapılır, birden fazla hafta kaçmışsa sırayla (dakikada bir) telafi edilir.
// Bu otomatik bir işlemdir; log kanalına düşmez, yalnızca dosya loguna yazılır.

import type { Guild } from "discord.js";
import { forfeitDueMatches, listLeaguesDueForPost, markPosted, type League } from "../db/leagues.ts";
import { maxRound } from "../db/matches.ts";
import { applyResultDeadline } from "../db/reports.ts";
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

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

export async function runDuePosts(ctx: AppContext, now = new Date()): Promise<void> {
  if (running) return; // önceki tur hâlâ sürüyorsa üst üste binme
  running = true;
  try {
    for (const league of listLeaguesDueForPost(ctx.db, now)) {
      await postDue(ctx, league, now);
    }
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

  // Süre sonu (01:59): son paylaşılan haftanın sonucu bildirilmemiş maçları 0-0 biter; bekleyen bildirimler onayı bekler.
  if (league.lastPostedRound > 0) {
    const drawn = applyResultDeadline(ctx.db, league.id, league.lastPostedRound);
    if (drawn > 0) log.info("Sonucu bildirilmeyen maçlar 0-0 yazıldı", { leagueId: league.id, round: league.lastPostedRound, drawn });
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
    return;
  }

  // Kapalı (yerine takım gelmemiş) takımların bu haftaki maçları hükmen; paylaşımdan önce ki tablo doğru olsun.
  const forfeited = forfeitDueMatches(ctx.db, league.id, plan.round, FORFEIT_SCORE);
  if (forfeited > 0) log.info("Kapalı takım maçları hükmen yazıldı", { leagueId: league.id, round: plan.round, forfeited });

  const w1 = await postWeek(guild, ctx, league, plan.round, scheduled);
  const w2 = await postStandings(guild, ctx, league, plan.playedRounds);
  if (w1 && w2) {
    log.warn("Paylaşım gönderilemedi, 1 saat sonra tekrar", { leagueId: league.id, round: plan.round, w1, w2 });
    markPosted(ctx.db, league.id, league.lastPostedRound, new Date(now.getTime() + RETRY_MS));
    return;
  }
  if (w1 || w2) log.warn("Paylaşım kısmen gönderildi", { leagueId: league.id, round: plan.round, w1, w2 });

  // Kadans takvime bağlı (now'a değil): telafi paylaşımı sonraki günü kaydırmaz.
  markPosted(ctx.db, league.id, plan.round, nextPeriod(scheduled));
  log.info("Haftanın fikstürü ve puan durumu paylaşıldı", { leagueId: league.id, round: plan.round, next: nextPeriod(scheduled).toISOString() });
}
