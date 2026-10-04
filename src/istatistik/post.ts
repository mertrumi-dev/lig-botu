// Krallık kanalı paylaşımı: her gün fikstürle birlikte (biten haftanın onaylı sonuçlarından) istatistik liderleri (gol / asist / CS),
// maçın adamı ve haftanın takımı görselleri. Veri yoksa (ilk hafta, hiç istatistik girilmemiş) görsel atılmaz.
// Maçın adamı / haftanın takımı için ayrı kanal ayarlıysa (TYL: haftanın・oyuncusu / haftanın・takımı) oraya, yoksa krallık kanalına düşer.
// Gönderim hataları işlemi durdurmaz; uyarı listesi döner ve dosya loguna yazılır.

import { AttachmentBuilder, type Guild, type MessageCreateOptions } from "discord.js";
import type { League } from "../db/leagues.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { POSITIONS, POSITION_KEYS } from "../kayit/positions.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { renderLeadersImage, renderMvpImage, renderTeamOfWeekImage, type LeaderKind } from "./image.ts";
import { hasAnyone, leaders, playerOfWeek, teamOfWeek } from "./rank.ts";
import { leagueTotals, roundTotals, type PlayerTotals } from "./stats.ts";

const LEADER_LABEL: Record<LeaderKind, string> = { goals: "Gol Kralı", assists: "Asist Kralı", cleanSheets: "CS Kralı" };
const LEADER_FILE: Record<LeaderKind, string> = { goals: "gol-krali.png", assists: "asist-krali.png", cleanSheets: "cs-krali.png" };

type Sendable = { send(options: MessageCreateOptions): Promise<unknown> };

function line(p: PlayerTotals | null): string {
  return p ? `**${p.gameName}** (${p.teamName})` : "—";
}

async function sendableChannel(guild: Guild, id: string | null): Promise<Sendable | null> {
  if (!id) return null;
  try {
    const ch = await guild.channels.fetch(id);
    return ch && ch.isTextBased() && ch.isSendable() ? ch : null;
  } catch {
    return null;
  }
}

/** Krallık görselleri için profil resmi / takım logosu yollarını DATA_DIR'e göre çözer. */
export function imagePaths(ctx: AppContext): { avatarPath: (p: PlayerTotals) => string | null; teamLogoPath: (teamId: number) => string | null } {
  return {
    // Kayıttaki görsel oyun içi profil ekran görüntüsüdür, fotoğraf olarak çizilmez (baş harfler).
    avatarPath: () => null,
    teamLogoPath: (teamId) => {
      const logo = findApplicationById(ctx.db, teamId)?.logoPath;
      return logo ? uploadAbsolutePath(ctx.config.dataDir, logo) : null;
    },
  };
}

/** Krallık kanalına günün görsellerini atar; uyarı metinlerini döner (boş → sorun yok). `late`: geç onay sonrası yeniden hesap. */
export async function postKings(ctx: AppContext, guild: Guild, league: League, playedRound: number, opts: { late?: boolean } = {}): Promise<string[]> {
  if (league.cupId !== null) return []; // kupalarda krallık / haftanın oyuncusu yok
  const lateNote = opts.late ? ` · 🔁 geç onay sonrası güncellendi` : "";
  if (!league.kingsChannelId) return [`${league.name} için krallık kanalı ayarlı değil (lig kartı → Kanallar); istatistik görselleri atılmadı.`];
  const totals = leagueTotals(ctx.db, league.id);
  if (totals.length === 0) {
    log.info("Krallık: henüz istatistik yok, görsel atılmadı", { leagueId: league.id, playedRound });
    return [];
  }
  const seasonNumber = getSeasonById(ctx.db, league.seasonId)?.number ?? 0;
  const warnings: string[] = [];
  const paths = imagePaths(ctx);

  const kings = await sendableChannel(guild, league.kingsChannelId);
  if (!kings) return ["Krallık kanalı bulunamadı ya da bot yazamıyor."];
  // Ayrı kanal ayarlı ama yazılamıyorsa uyarı verilir, görsel krallık kanalına düşer.
  const channelFor = async (id: string | null, label: string): Promise<Sendable> => {
    if (!id) return kings;
    const ch = await sendableChannel(guild, id);
    if (ch) return ch;
    warnings.push(`${label} kanalı bulunamadı ya da bot yazamıyor; görsel krallık kanalına atıldı.`);
    return kings;
  };

  // 1) İstatistik liderleri (sezon toplamı) → krallık kanalı
  try {
    const files: AttachmentBuilder[] = [];
    const captions: string[] = [];
    for (const kind of ["goals", "assists", "cleanSheets"] as const) {
      const rows = leaders(totals, kind, 3);
      if (rows.length === 0) continue;
      files.push(new AttachmentBuilder(await renderLeadersImage(kind, rows, { ...paths, leagueName: league.name, seasonNumber, chip: `${league.name.toLocaleUpperCase("tr-TR")} · ${playedRound}. HAFTA SONU` }), { name: LEADER_FILE[kind] }));
      captions.push(`${LEADER_LABEL[kind]}: ${line(rows[0]!)} — ${rows[0]![kind]}`);
    }
    if (files.length > 0) {
      await kings.send({ content: [`📊 **${league.name} — İstatistik Liderleri** · ${playedRound}. hafta sonrası${lateNote}`, ...captions].join("\n"), files });
    }
  } catch (err) {
    log.error("Krallık: liderler gönderilemedi", { err, leagueId: league.id });
    warnings.push("İstatistik liderleri görseli gönderilemedi.");
  }

  // 2) Maçın adamı + haftanın takımı (biten haftanın istatistikleri) → ayrı kanal ayarlıysa oraya
  const week = roundTotals(ctx.db, league.id, playedRound);
  const mvp = playerOfWeek(week);
  if (mvp) {
    try {
      const png = await renderMvpImage({
        seasonNumber,
        round: playedRound,
        leagueName: league.name,
        player: mvp,
        avatarPath: paths.avatarPath(mvp),
        teamLogoPath: paths.teamLogoPath(mvp.teamId),
      });
      const target = await channelFor(league.potwChannelId, "Haftanın oyuncusu");
      await target.send({
        content: `⭐ **${playedRound}. Haftanın Adamı:** ${line(mvp)} — ${mvp.goals} gol · ${mvp.assists} asist · ${mvp.cleanSheets} CS${lateNote}`,
        files: [new AttachmentBuilder(png, { name: "haftanin-oyuncusu.png" })],
      });
    } catch (err) {
      log.error("Krallık: maçın adamı gönderilemedi", { err, leagueId: league.id });
      warnings.push("Maçın adamı görseli gönderilemedi.");
    }
  }
  const team = teamOfWeek(week);
  if (hasAnyone(team)) {
    try {
      const png = await renderTeamOfWeekImage({ ...paths, seasonNumber, round: playedRound, leagueName: league.name, team });
      const lines = POSITION_KEYS.map((p) => `${POSITIONS[p].short}: ${line(team.starters[p])} · yedek: ${line(team.subs[p])}`);
      const missing = week.filter((p) => p.position === null).length;
      const target = await channelFor(league.totwChannelId, "Haftanın takımı");
      await target.send({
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
