// /profil ve /takim mesajının içeriği (görsel; çizilemezse yazılı kartlar). Komutlar ve demo senaryosu aynı yerden üretir.

import { AttachmentBuilder, type EmbedBuilder } from "discord.js";
import { existsSync } from "node:fs";
import type { Database } from "../db/index.ts";
import type { Season } from "../db/seasons.ts";
import { findApplicationById } from "../db/teams.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { logoAttachmentName } from "../takim/staffMessage.ts";
import { loadPlayerProfile, loadTeamProfile } from "./data.ts";
import { renderPlayerProfileImage, renderTeamProfileImage } from "./image.ts";
import { buildPlayerProfileEmbeds, buildTeamProfileEmbeds } from "./view.ts";

export interface ProfilePayload {
  readonly embeds?: EmbedBuilder[];
  readonly files: AttachmentBuilder[];
}

const existing = (p: string | null) => (p && existsSync(p) ? p : null);

/** Oyuncu profili; oyuncu yoksa null. */
export async function playerProfilePayload(db: Database, dataDir: string, playerId: number, season: Season | null): Promise<ProfilePayload | null> {
  const profile = loadPlayerProfile(db, playerId, season);
  if (!profile) return null;
  const avatar = uploadAbsolutePath(dataDir, profile.player.avatarPath);
  const teamApp = profile.current?.team ? findApplicationById(db, profile.current.team.id) : null;
  const teamLogo = teamApp ? uploadAbsolutePath(dataDir, teamApp.logoPath) : null;
  try {
    // Asıl görünüm: Maçkolik düzeninde tek görsel (src/profil/image.ts)
    const png = await renderPlayerProfileImage({ profile, avatarPath: existing(avatar), teamLogoPath: existing(teamLogo) });
    return { files: [new AttachmentBuilder(png, { name: `profil-${profile.player.id}.png` })] };
  } catch (err) {
    // Görsel çizilemezse eski yazılı kartlar
    log.error("Profil görseli çizilemedi; yazılı karta düşülüyor", { playerId: profile.player.id, err });
    const name = `profil-${profile.player.id}.${avatar.split(".").pop() ?? "png"}`;
    const files = existsSync(avatar) ? [new AttachmentBuilder(avatar, { name })] : [];
    return { embeds: buildPlayerProfileEmbeds(profile, files.length > 0 ? name : null), files };
  }
}

/** Takım profili; takım yoksa null. */
export async function teamProfilePayload(db: Database, dataDir: string, teamId: number): Promise<ProfilePayload | null> {
  const profile = loadTeamProfile(db, teamId);
  if (!profile) return null;
  const logo = uploadAbsolutePath(dataDir, profile.team.logoPath);
  try {
    const png = await renderTeamProfileImage({ profile, logoPath: existing(logo) });
    return { files: [new AttachmentBuilder(png, { name: `takim-${profile.team.id}.png` })] };
  } catch (err) {
    log.error("Takım görseli çizilemedi; yazılı karta düşülüyor", { teamId: profile.team.id, err });
    const name = logoAttachmentName(profile.team);
    const files = existsSync(logo) ? [new AttachmentBuilder(logo, { name })] : [];
    return { embeds: buildTeamProfileEmbeds(profile, files.length > 0 ? name : null), files };
  }
}
