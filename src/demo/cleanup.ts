// Demo "Temizle": demonun oluşturduğu her şey geri alınır — takım rolleri ve emojileri silinir, verilen kayıtlı / kaptan rolleri
// geri alınır, demo ligi (fikstür, sonuçlar, arşiv), demo takımları, demo oyuncu kayıtları ve onların Rush/Ranked verisi silinir.
// Gerçek kayıtlara dokunulmaz (demo yalnızca kaydı olmayan üyeleri almıştı). Demo sürerken botun kanallara attığı mesajlar ve
// açtığı konular da silinir (`messages.ts`; sunucu genelindeki sabit paneller kalır).

import type { Guild } from "discord.js";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { refreshLeaderboards, refreshRushQueue } from "../elo/flow.ts";
import { log } from "../logger.ts";
import { applyMentionPolicy, stopDemoLoop } from "./engine.ts";
import { deleteDemoMessages } from "./messages.ts";
import { deleteDemoRecords, demoPlayers, demoTeamIds } from "./state.ts";

export interface CleanupResult {
  readonly players: number;
  readonly teams: number;
  readonly leagues: number;
  readonly messagesDeleted: number;
  readonly warnings: string[];
}

export async function cleanupDemo(ctx: AppContext, guild: Guild): Promise<CleanupResult> {
  stopDemoLoop();
  const warnings: string[] = [];
  const players = demoPlayers(ctx.db, guild.id);
  const teamIds = demoTeamIds(ctx.db, guild.id);
  const settings = getGuildSettings(ctx.db, guild.id);
  const apps = teamIds.map((id) => findApplicationById(ctx.db, id)).filter((a) => a !== null);

  // Discord: takım rolleri / emojileri, kaptan rolü, kayıtlı rolü
  const captains = new Set(apps.flatMap((a) => getRoster(ctx.db, a.id).filter((m) => m.role !== "player").map((m) => m.discordUserId)));
  for (const app of apps) {
    if (app.roleId) await guild.roles.delete(app.roleId, "Demo temizliği").catch(() => warnings.push(`${app.name} rolü silinemedi.`));
    if (app.emojiId) await guild.emojis.delete(app.emojiId, "Demo temizliği").catch(() => null);
  }
  for (const p of players) {
    const remove = [
      ...(p.roleAdded && settings.registeredRoleId ? [settings.registeredRoleId] : []),
      ...(captains.has(p.discordUserId) && settings.captainRoleId ? [settings.captainRoleId] : []),
    ];
    if (remove.length === 0) continue;
    const member = await guild.members.fetch(p.discordUserId).catch(() => null);
    if (member) await member.roles.remove(remove, "Demo temizliği").catch(() => warnings.push(`${member.displayName} rolleri geri alınamadı.`));
  }

  // Discord: demo boyunca atılan mesajlar ve konular. Kayıtlar veritabanı işleminde silinir; buradan önce hata olursa
  // Temizle yeniden basıldığında kalanlar tekrar denenir.
  const messages = await deleteDemoMessages(ctx, guild);
  if (messages.failed > 0) warnings.push(`${messages.failed} demo mesajı ya da konusu silinemedi (izin ya da arşivli konu).`);

  // Veritabanı: tek işlem; sıra yabancı anahtarlara göre
  const ids = players.map((p) => p.playerId);
  const ph = (n: number) => (n === 0 ? "NULL" : Array.from({ length: n }, () => "?").join(", "));
  let leagues = 0;
  ctx.db.exec("BEGIN");
  try {
    ctx.db.prepare(`DELETE FROM elo_matches WHERE id IN (SELECT match_id FROM elo_match_players WHERE player_id IN (${ph(ids.length)}))`).run(...ids);
    ctx.db.prepare(`DELETE FROM elo_parties WHERE leader_player_id IN (${ph(ids.length)}) OR id IN (SELECT party_id FROM elo_party_members WHERE player_id IN (${ph(ids.length)}))`).run(...ids, ...ids);
    ctx.db.prepare(`DELETE FROM elo_penalties WHERE player_id IN (${ph(ids.length)})`).run(...ids);
    ctx.db.prepare(`DELETE FROM elo_queue WHERE player_id IN (${ph(ids.length)})`).run(...ids);
    ctx.db.prepare(`DELETE FROM transfers WHERE player_id IN (${ph(ids.length)}) OR team_id IN (${ph(teamIds.length)})`).run(...ids, ...teamIds);
    ctx.db.prepare(`DELETE FROM releases WHERE player_id IN (${ph(ids.length)}) OR team_id IN (${ph(teamIds.length)})`).run(...ids, ...teamIds);
    // Demo takımlarıyla kurulmuş kupalar (kupa maçları ve takımları kupayla birlikte gider).
    ctx.db.prepare(`DELETE FROM cups WHERE id IN (SELECT cup_id FROM cup_teams WHERE team_id IN (${ph(teamIds.length)}))`).run(...teamIds);
    leagues = Number(ctx.db.prepare(`DELETE FROM leagues WHERE id IN (SELECT league_id FROM league_teams WHERE team_application_id IN (${ph(teamIds.length)}))`).run(...teamIds).changes);
    ctx.db.prepare(`DELETE FROM match_stats WHERE player_id IN (${ph(ids.length)})`).run(...ids);
    ctx.db.prepare(`DELETE FROM team_members WHERE player_id IN (${ph(ids.length)})`).run(...ids);
    ctx.db.prepare(`DELETE FROM team_applications WHERE id IN (${ph(teamIds.length)})`).run(...teamIds);
    ctx.db.prepare(`DELETE FROM players WHERE id IN (${ph(ids.length)})`).run(...ids);
    deleteDemoRecords(ctx.db, guild.id);
    ctx.db.exec("COMMIT");
  } catch (err) {
    ctx.db.exec("ROLLBACK");
    throw err;
  }
  rmSync(join(ctx.config.dataDir, "uploads", "demo"), { recursive: true, force: true });
  applyMentionPolicy(ctx, guild.id);
  // Sabit Rush kuyruğu ve liderlik tabloları demo oyuncuları olmadan yeniden çizilsin.
  await refreshRushQueue(ctx, guild).catch(() => null);
  await refreshLeaderboards(ctx, guild).catch(() => []);
  log.info("Demo temizlendi", { guildId: guild.id, players: ids.length, teams: teamIds.length, leagues, messages: messages.deleted });
  return { players: ids.length, teams: teamIds.length, leagues, messagesDeleted: messages.deleted, warnings };
}
