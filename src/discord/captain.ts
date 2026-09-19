// Kaptan akışlarının ortak parçası (maç sonucu, saat ayarlama): basan kişi hangi takımın kaptanı, takım referansı.

import { findActiveByUser } from "../db/players.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { findActiveByPlayer, findApplicationById, getRoster } from "../db/teams.ts";
import type { AppContext } from "./types.ts";

export interface CaptainContext {
  readonly teamId: number;
  readonly seasonId: number;
}

export interface TeamRef {
  readonly id: number;
  readonly name: string;
  readonly roleId: string | null;
  /** Kaptanların Discord ID'leri (C1, C2) */
  readonly captainIds: readonly string[];
}

/** Basan kişi onaylı kayıtlı ve bir takımın C1/C2 kaptanı mı? */
export function captainContext(ctx: AppContext, guildId: string, userId: string): CaptainContext | null {
  const season = getCurrentSeason(ctx.db, guildId);
  const me = findActiveByUser(ctx.db, guildId, userId);
  if (!season || !me || me.status !== "approved") return null;
  const found = findActiveByPlayer(ctx.db, season.id, me.id);
  if (!found || found.application.status !== "approved" || found.role === "player") return null;
  return { teamId: found.application.id, seasonId: season.id };
}

export function teamRef(ctx: AppContext, teamId: number): TeamRef {
  const app = findApplicationById(ctx.db, teamId);
  const captains = getRoster(ctx.db, teamId).filter((m) => m.role !== "player").map((m) => m.discordUserId);
  return { id: teamId, name: app?.name ?? `#${teamId}`, roleId: app?.roleId ?? null, captainIds: captains };
}
