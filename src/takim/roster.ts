// Kadro çözümleme ve karşılaştırma. Kaptanın başvuru/düzenlemesi ile yetkilinin kadro düzenlemesi aynı kuralları kullanır.

import { userMention } from "discord.js";
import type { Database } from "../db/index.ts";
import { findActiveByUser, findApprovedByUsers } from "../db/players.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findActiveByPlayer, type MemberRole, type RosterInput } from "../db/teams.ts";
import type { RosterShape } from "./validation.ts";

export type ResolvedMember = RosterInput & { readonly discordUserId: string };

/**
 * Başvuruda isim/ID'si sorulacak kadro üyeleri (kullanıcı kararı 2026-10-09): yalnızca veritabanında onaylı kaydı olmayanlar.
 * `alreadyInRoster`: düzenlemede kadroda zaten olanlar (onlar da sorulmaz). Sıra kadro sırasıdır.
 */
export function playersNeedingIdentity(db: Database, guildId: string, all: readonly string[], alreadyInRoster: ReadonlySet<string>): string[] {
  const registered = findApprovedByUsers(db, guildId, all);
  return all.filter((id) => !alreadyInRoster.has(id) && !registered.has(id));
}

/** Discord kullanıcılarını kayıtlı oyunculara çevirir; kayıtsız ve başka takımdakileri listeler. ownAppId: kendi kadrosu çakışma sayılmaz. */
export function resolveRoster(
  db: Database,
  guildId: string,
  seasonId: number,
  shape: RosterShape,
  ownAppId: number | null,
): { ok: true; value: ResolvedMember[] } | { ok: false; errors: string[] } {
  const players = findApprovedByUsers(db, guildId, shape.all);
  const errors: string[] = [];
  const seasonNumber = getSeasonById(db, seasonId)?.number ?? 0;

  const unregistered = shape.all.filter((id) => !players.has(id));
  // Kaydı yetkili onayı bekleyen oyuncu ayrı yazılır; "kayıtlı değil" görüp yeniden kayıt olmaya çalışmasın.
  const pending = unregistered.filter((id) => findActiveByUser(db, guildId, id)?.status === "pending");
  const missing = unregistered.filter((id) => !pending.includes(id));
  if (missing.length > 0) errors.push(`Veritabanında yok (önce takım başvurusu / transfer ya da Manuel Kayıt ile eklenmeli): ${missing.map(userMention).join(", ")}`);
  if (pending.length > 0) errors.push(`Kaydı henüz yetkili onayı bekliyor: ${pending.map(userMention).join(", ")}`);

  const value: ResolvedMember[] = [];
  for (const discordUserId of shape.all) {
    const player = players.get(discordUserId);
    if (!player) continue;
    const found = findActiveByPlayer(db, seasonId, player.id);
    if (found && found.application.id !== ownAppId) {
      errors.push(`${userMention(discordUserId)} zaten **${found.application.name}** takımında.`);
      continue;
    }
    const role = discordUserId === shape.c1 ? "c1" : discordUserId === shape.c2 ? "c2" : "player";
    if (role !== "player" && player.captainBanUntilSeason !== null && player.captainBanUntilSeason >= seasonNumber) {
      errors.push(`${userMention(discordUserId)} kapatılan bir takımın kaptanıydı; ${player.captainBanUntilSeason}. sezon sonuna kadar kaptan olamaz (oyuncu olabilir).`);
      continue;
    }
    value.push({ playerId: player.id, role, discordUserId });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export interface RosterDiff<T extends ResolvedMember> {
  readonly added: T[];
  readonly removed: T[];
  readonly roleChanged: Array<{ member: T; from: MemberRole }>;
  readonly changed: boolean;
}

/** İki kadro arasındaki fark: giren, çıkan ve rolü değişen oyuncular (oyuncu ID'sine göre). */
export function rosterDiff<T extends ResolvedMember>(before: readonly T[], after: readonly T[]): RosterDiff<T> {
  const beforeById = new Map(before.map((m) => [m.playerId, m]));
  const afterById = new Map(after.map((m) => [m.playerId, m]));
  const added = after.filter((m) => !beforeById.has(m.playerId));
  const removed = before.filter((m) => !afterById.has(m.playerId));
  const roleChanged: Array<{ member: T; from: MemberRole }> = [];
  for (const m of after) {
    const old = beforeById.get(m.playerId);
    if (old && old.role !== m.role) roleChanged.push({ member: m, from: old.role });
  }
  return { added, removed, roleChanged, changed: added.length + removed.length + roleChanged.length > 0 };
}
