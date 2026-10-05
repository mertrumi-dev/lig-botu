// Haftası bitmiş maç için 02:00 süre sonu kuralının sonradan uygulanması (lig/scheduler.ts'teki 02:00 adımıyla aynı sonuç).
// 02:00'de açık "rakip gelmedi" talebi olan maç 0-0 yazılmaz, yetkili kararını bekler. Talep reddedildiğinde maçın haftası bitmişse
// maç burada kapanır: 0-0, bildirilmedi (puansız); sonuç kanalına yazılır, canlı puan tablosu yenilenir ve hükmen birikimi
// (bildirmeme de sayılır) kontrol edilir.

import type { Guild } from "discord.js";
import type { League } from "../db/leagues.ts";
import type { Match } from "../db/matches.ts";
import { applyResultDeadline } from "../db/reports.ts";
import type { AppContext } from "../discord/types.ts";
import { checkForfeitAlerts } from "../lig/alerts.ts";
import { refreshLiveStandings } from "../lig/live.ts";
import { log } from "../logger.ts";
import { postResultMessage } from "../mac/post.ts";

/**
 * Maçın oynandığı haftanın (kupada günün) süresi bitti mi: sıradaki hafta atılmış ya da atılma zamanı gelmiş (02:00 kapanışı
 * sürüyor olabilir), son hafta / kupa turu kapanmış (sıradaki paylaşım yok) ya da lig devam etmiyor. Bittiyse o maça 02:00 kuralı
 * kendiliğinden uygulanmış (ya da uygulanıyor) sayılır; sonradan açılan maç bir daha kendiliğinden kapanmaz.
 */
export function roundClosed(league: Pick<League, "status" | "lastPostedRound" | "nextPostAt">, playRound: number, now = new Date()): boolean {
  return league.status !== "active" || league.lastPostedRound !== playRound || league.nextPostAt === null || new Date(league.nextPostAt).getTime() <= now.getTime();
}

/**
 * Talebi reddedilen maç (saati kesinleşmişti): haftası bittiyse ve hâlâ oynanmamış, bildirimsizse 02:00'deki gibi 0-0 kapanır ve
 * duyurulur. Hafta sürüyorsa hiçbir şey yapmaz (kaptan bildirir ya da 02:00 kapatır). Maç kapandıysa `closed` ve varsa sonuç
 * kanalı uyarısı döner.
 */
export async function applyLateResultDeadline(ctx: AppContext, guild: Guild, league: League, match: Match): Promise<{ closed: boolean; warning: string | null }> {
  if (!roundClosed(league, match.playRound)) return { closed: false, warning: null };
  if (applyResultDeadline(ctx.db, league.id, match.playRound, match.id) === 0) return { closed: false, warning: null };
  log.info("Haftası bitmiş maç 0-0 (puansız) yazıldı", { leagueId: league.id, round: match.playRound, matchId: match.id });
  const r = await postResultMessage(ctx, guild, league.resultsChannelId, {
    leagueId: league.id, round: match.round, homeTeamId: match.homeTeamId, awayTeamId: match.awayTeamId, homeScore: 0, awayScore: 0, stats: [], note: "Sonuç bildirilmedi",
  });
  if (r.warning) log.warn("Otomatik sonuç yayınlanamadı", { leagueId: league.id, matchId: match.id, warning: r.warning });
  await checkForfeitAlerts(ctx, guild, match.id, [match.homeTeamId, match.awayTeamId]);
  await refreshLiveStandings(ctx, guild, league.id);
  return { closed: true, warning: r.warning };
}
