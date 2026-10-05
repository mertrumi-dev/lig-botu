// Hükmen birikimi kartı: yetkili kanalına bir kez düşer; "Takımı Kapat" mevcut kapatma onayına gider (ana yönetici), "Yok Say" kartı kapatır.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type Guild } from "discord.js";
import { findLeagueById } from "../db/leagues.ts";
import { findMatchById } from "../db/matches.ts";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { log } from "../logger.ts";
import { FORFEIT_ALERT_PER_HALF, FORFEIT_ALERT_PER_SEASON, accumulation, claimForfeitAlert } from "./forfeits.ts";
import { LIG_IDS } from "./panel.ts";

/** Bir maç hükmen/bildirilmedi olarak kapandıktan sonra: ilgili takım(lar) için eşik kontrolü ve gerekiyorsa kart. */
export async function checkForfeitAlerts(ctx: AppContext, guild: Guild, matchId: number, teamIds: readonly number[]): Promise<void> {
  const match = findMatchById(ctx.db, matchId);
  if (!match) return;
  const league = findLeagueById(ctx.db, match.leagueId);
  if (!league || league.status !== "active" || league.cupId !== null) return; // kupada takım kapatma yok
  for (const teamId of teamIds) {
    const kind = claimForfeitAlert(ctx.db, league.id, teamId, match.half);
    if (!kind) continue;
    const a = accumulation(ctx.db, league.id, teamId, match.half);
    const app = findApplicationById(ctx.db, teamId);
    const name = app?.name ?? `#${teamId}`;
    log.warn("Hükmen birikimi eşiği aşıldı", { leagueId: league.id, teamId, kind, ...a });
    const settings = getGuildSettings(ctx.db, guild.id);
    if (!settings.staffChannelId) continue;
    try {
      const channel = await guild.channels.fetch(settings.staffChannelId);
      if (!channel || !channel.isTextBased() || !channel.isSendable()) continue;
      const embed = new EmbedBuilder()
        .setColor(UI_COLORS.warning)
        .setTitle(`⚠️ ${name} — hükmen birikimi`)
        .setDescription(
          [
            `**${league.name}** · ${kind === "season" ? `sezonda **${a.seasonForfeits + a.seasonUnreported}** (eşik ${FORFEIT_ALERT_PER_SEASON})` : `${match.half}. devrede **${a.halfForfeits + a.halfUnreported}** (eşik ${FORFEIT_ALERT_PER_HALF})`}`,
            `Hükmen kaybı: ${a.seasonForfeits} · bildirilmeyen maç: ${a.seasonUnreported} (sezon toplamı)`,
            "",
            "Takımı kapatırsanız kalan maçları hükmen olur ve kaptanlarına sonraki sezon kaptanlık yasağı uygulanır. Kapatma yalnızca ana yönetici içindir.",
          ].join("\n"),
        )
        .setFooter({ text: "TYL Lig Botu" })
        .setTimestamp();
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(LIG_IDS.closeConfirm(league.id, teamId)).setLabel("Takımı Kapat").setEmoji("⛔").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(LIG_IDS.ignoreAlert(league.id, teamId)).setLabel("Yok Say").setStyle(ButtonStyle.Secondary),
      );
      await channel.send({ embeds: [embed], components: [row] });
    } catch (err) {
      log.error("Hükmen birikimi kartı gönderilemedi", { err, leagueId: league.id, teamId });
    }
  }
}
