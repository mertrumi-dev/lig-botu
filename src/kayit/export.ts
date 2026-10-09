// Veritabanındaki kayıtlı oyuncuların listesi (/oyuncular; kullanıcı isteği 2026-10-09). Saf: veritabanından okur, metin üretir.

import type { Database } from "../db/index.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { findActiveByPlayer } from "../db/teams.ts";
import { POSITIONS, type Position } from "./positions.ts";

export interface PlayerExportRow {
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
  readonly position: Position | null;
  /** Bu sezonki takımı (yoksa null) */
  readonly teamName: string | null;
  readonly registeredAt: string;
}

/** Onaylı (veritabanında olan) oyuncular, oyun içi isme göre sıralı. */
export function listRegisteredPlayers(db: Database, guildId: string): PlayerExportRow[] {
  const season = getCurrentSeason(db, guildId);
  const rows = db
    .prepare("SELECT id, discord_user_id, game_name, game_id, position, decided_at, created_at FROM players WHERE guild_id = ? AND status = 'approved'")
    .all(guildId) as Array<{ id: number; discord_user_id: string; game_name: string; game_id: string; position: Position | null; decided_at: string | null; created_at: string }>;
  return rows
    .map((r) => ({
      discordUserId: r.discord_user_id,
      gameName: r.game_name,
      gameId: r.game_id,
      position: r.position,
      teamName: season ? (findActiveByPlayer(db, season.id, r.id)?.application.name ?? null) : null,
      registeredAt: r.decided_at ?? r.created_at,
    }))
    .sort((a, b) => a.gameName.localeCompare(b.gameName, "tr-TR"));
}

const csvCell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Excel / Google Sheets'te açılan CSV (UTF-8 BOM'lu ki Türkçe harfler bozulmasın). */
export function playersCsv(rows: readonly PlayerExportRow[]): string {
  const head = ["Oyun içi isim", "Oyun ID", "Mevki", "Takım", "Discord ID", "Kayıt tarihi"];
  const body = rows.map((r) => [r.gameName, r.gameId, r.position ? POSITIONS[r.position].short : "", r.teamName ?? "", r.discordUserId, r.registeredAt.slice(0, 10)].map(csvCell).join(","));
  return `﻿${[head.join(","), ...body].join("\n")}\n`;
}
