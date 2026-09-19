// Krallık kanalı paylaşımı: her gün fikstürle birlikte (biten haftanın onaylı sonuçlarından) istatistik liderleri (gol / asist / CS),
// maçın adamı ve haftanın takımı görselleri. Veri yoksa (ilk hafta, hiç istatistik girilmemiş) görsel atılmaz.
// Gönderim hataları işlemi durdurmaz; uyarı listesi döner ve dosya loguna yazılır.

import { AttachmentBuilder, type Guild } from "discord.js";
import type { League } from "../db/leagues.ts";
import { getSeasonById } from "../db/seasons.ts";
import { getGuildSettings } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { POSITIONS, POSITION_KEYS } from "../kayit/positions.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { renderLeadersImage, renderMvpImage, renderTeamOfWeekImage, type LeaderKind } from "./image.ts";
import { hasAnyone, leaders, playerOfWeek, teamOfWeek } from "./rank.ts";
import { leagueTotals, roundTotals, type PlayerTotals } from "./stats.ts";

const LEADER_LABEL: Record<LeaderKind, string> = { goals: "Gol Kralı", assists: "Asist Kralı", cleanSheets: "CS Kralı" };
const LEADER_FILE: Record<LeaderKind, string> = { goals: "gol-krali.png", assists: "asist-krali.png", cleanSheets: "cs-krali.png" };

function line(p: PlayerTotals | null): string {
  return p ? `**${p.gameName}** (${p.teamName})` : "—";
}

/** Krallık kanalına günün görsellerini atar; uyarı metinlerini döner (boş → sorun yok). `late`: geç onay sonrası yeniden hesap. */
export async function postKings(ctx: AppContext, guild: Guild, league: League, playedRound: number, opts: { late?: boolean } = {}): Promise<string[]> {
  const lateNote = opts.late ? ` · 🔁 geç onay sonrası güncellendi` : "";
  const settings = getGuildSettings(ctx.db, guild.id);
  if (!settings.kingsChannelId) return ["Krallık kanalı ayarlı değil (Kanal Ayarla → Maç kanalları); istatistik görselleri atılmadı."];
  const totals = leagueTotals(ctx.db, league.id);
  if (totals.length === 0) {
    log.info("Krallık: henüz istatistik yok, görsel atılmadı", { leagueId: league.id, playedRound });
    return [];
  }
  const seasonNumber = getSeasonById(ctx.db, league.seasonId)?.number ?? 0;
  const warnings: string[] = [];

  let channel;
  try {
    channel = await guild.channels.fetch(settings.kingsChannelId);
  } catch {
    channel = null;
  }
  if (!channel || !channel.isTextBased() || !channel.isSendable()) return ["Krallık kanalı bulunamadı ya da bot yazamıyor."];

  // 1) İstatistik liderleri (sezon toplamı)
  try {
    const files: AttachmentBuilder[] = [];
    const captions: string[] = [];
    for (const kind of ["goals", "assists", "cleanSheets"] as const) {
      const rows = leaders(totals, kind, 3);
      if (rows.length === 0) continue;
      files.push(new AttachmentBuilder(await renderLeadersImage(kind, rows), { name: LEADER_FILE[kind] }));
      captions.push(`${LEADER_LABEL[kind]}: ${line(rows[0]!)} — ${rows[0]![kind]}`);
    }
    if (files.length > 0) {
      await channel.send({ content: [`📊 **${league.name} — İstatistik Liderleri** · ${playedRound}. hafta sonrası${lateNote}`, ...captions].join("\n"), files });
    }
  } catch (err) {
    log.error("Krallık: liderler gönderilemedi", { err, leagueId: league.id });
    warnings.push("İstatistik liderleri görseli gönderilemedi.");
  }

  // 2) Maçın adamı + haftanın takımı (biten haftanın istatistikleri)
  const week = roundTotals(ctx.db, league.id, playedRound);
  const mvp = playerOfWeek(week);
  if (mvp) {
    try {
      const png = await renderMvpImage({ seasonNumber, player: mvp, avatarPath: uploadAbsolutePath(ctx.config.dataDir, mvp.avatarPath) });
      await channel.send({
        content: `⭐ **${playedRound}. Haftanın Adamı:** ${line(mvp)} — ${mvp.goals} gol · ${mvp.assists} asist · ${mvp.cleanSheets} CS${lateNote}`,
        files: [new AttachmentBuilder(png, { name: "macin-adami.png" })],
      });
    } catch (err) {
      log.error("Krallık: maçın adamı gönderilemedi", { err, leagueId: league.id });
      warnings.push("Maçın adamı görseli gönderilemedi.");
    }
  }
  const team = teamOfWeek(week);
  if (hasAnyone(team)) {
    try {
      const png = await renderTeamOfWeekImage({ seasonNumber, team });
      const lines = POSITION_KEYS.map((p) => `${POSITIONS[p].short}: ${line(team.starters[p])} · yedek: ${line(team.subs[p])}`);
      const missing = week.filter((p) => p.position === null).length;
      await channel.send({
        content: [`🏆 **${playedRound}. Haftanın Takımı**${lateNote}`, ...lines, ...(missing > 0 ? [`⚠️ Mevkisi kayıtlı olmayan ${missing} oyuncu değerlendirilemedi (yetkili paneli → Oyuncu Güncelle → Mevki).`] : [])].join("\n"),
        files: [new AttachmentBuilder(png, { name: "haftanin-takimi.png" })],
      });
    } catch (err) {
      log.error("Krallık: haftanın takımı gönderilemedi", { err, leagueId: league.id });
      warnings.push("Haftanın takımı görseli gönderilemedi.");
    }
  }
  log.info("Krallık görselleri paylaşıldı", { leagueId: league.id, playedRound, late: Boolean(opts.late), mvp: mvp?.gameName ?? null, totw: hasAnyone(team), warnings });
  return warnings;
}
