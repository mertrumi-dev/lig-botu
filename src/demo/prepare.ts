// Demo "Hazırla": seçilen roldeki (ör. player) üyelerden rastgele oyuncular lige kayıtlı sayılır (kayıtlı rolü verilir, profil
// resmi indirilir), 8 takım logosuyla birlikte BEKLEYEN takım başvurusu olarak açılır. Başvurular sonra olağan akışla
// (/basvuru kapat → yetkili kanalında Onayla) ilerler. Zaten kaydı olan üyeler alınmaz (Temizle gerçek kayıtlara dokunmasın);
// sunucuda gerçek kayıt ya da bu sezonun takım başvurusu varsa demo hiç hazırlanmaz.

import type { Guild, GuildMember } from "discord.js";
import { randomBytes } from "node:crypto";
import { approve, findActiveByUser, insertPending, DuplicateRegistrationError } from "../db/players.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { getGuildSettings } from "../db/settings.ts";
import { TeamNameTakenError, createApplication, listApplications } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { POSITION_KEYS, type Position } from "../kayit/positions.ts";
import { validateGameName } from "../kayit/validation.ts";
import { log } from "../logger.ts";
import { UploadError, saveUploadFromUrl } from "../storage/uploads.ts";
import { teamNameKey } from "../takim/validation.ts";
import { DEMO_TEAMS, renderTeamCrest, saveDemoFile } from "./art.ts";
import { addDemoPlayer, addDemoTeam, createDemo, getDemo } from "./state.ts";

export const TEAM_SIZE = 6; // C1 + C2 + 4 oyuncu
const NEEDED = DEMO_TEAMS.length * TEAM_SIZE;
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
/** Arama sorguları (kullanıcı adı / takma ad önekleri): üye listesi izni (GuildMembers) yoksa rol üyelerini bu yolla toplarız. */
const SEARCH_PREFIXES = [..."abcdefghijklmnopqrstuvwxyz0123456789_.çğıöşü"];

export class DemoError extends Error {
  override readonly name = "DemoError";
}

/** Roldeki (bot olmayan) üyeler. Önce tam liste (GuildMembers izni gerekir), olmazsa önek aramasıyla toplanır. */
export async function fetchRoleMembers(guild: Guild, roleId: string, want: number): Promise<GuildMember[]> {
  const found = new Map<string, GuildMember>();
  const keep = (m: GuildMember) => {
    if (!m.user.bot && m.roles.cache.has(roleId)) found.set(m.id, m);
  };
  try {
    let after: string | undefined;
    for (let page = 0; page < 20; page++) {
      const batch = await guild.members.list({ limit: 1000, ...(after ? { after } : {}) });
      batch.forEach(keep);
      if (batch.size < 1000) break;
      after = batch.lastKey();
    }
    return [...found.values()];
  } catch (err) {
    log.info("Demo: üye listesi alınamadı (GuildMembers izni yok olabilir); aramayla toplanıyor", { err: (err as Error).message });
  }
  for (const q of SEARCH_PREFIXES) {
    try {
      (await guild.members.search({ query: q, limit: 1000 })).forEach(keep);
    } catch (err) {
      log.warn("Demo: üye araması başarısız", { err, q });
    }
    if (found.size >= want * 3) break; // rastgele seçim için yeterli havuz
  }
  return [...found.values()];
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

function gameNameOf(m: GuildMember, n: number): string {
  for (const raw of [m.displayName, m.user.globalName ?? "", m.user.username]) {
    const v = validateGameName(raw.replace(/[#@`*_~|]/g, ""));
    if (v.ok) return v.value;
  }
  return `Oyuncu${n}`;
}

/** Takım içi mevkiler: her takımda en az bir GK/DEF/OS/FW, kalan ikisi rastgele. */
function teamPositions(): Position[] {
  return shuffle([...POSITION_KEYS, POSITION_KEYS[Math.floor(Math.random() * 4)]!, POSITION_KEYS[1 + Math.floor(Math.random() * 3)]!]);
}

export interface PrepareResult {
  readonly players: number;
  readonly teams: string[];
  readonly warnings: string[];
}

export async function prepareDemo(ctx: AppContext, guild: Guild, sourceRoleId: string, by: string): Promise<PrepareResult> {
  if (getDemo(ctx.db, guild.id)) throw new DemoError("Zaten hazırlanmış bir demo var. Önce **Temizle**.");
  const season = getCurrentSeason(ctx.db, guild.id);
  if (!season || !season.applicationsOpen) throw new DemoError("Önce takım başvurularını aç (`/basvuru ac`). Demo takımları başvuru olarak gelir.");
  // Gerçek kayıt ya da bu sezonun başvurusu varken hazırlanmaz: demo akışı (başvuruları kapat, onayla) onlara da dokunur, Temizle de
  // demo sürerken botun attığı mesajları siler. Demo yokken (yukarıda) bu satırların hiçbiri demonun değildir.
  const realPlayer = ctx.db.prepare("SELECT 1 FROM players WHERE guild_id = ? AND status IN ('pending', 'approved') LIMIT 1").get(guild.id);
  if (realPlayer || listApplications(ctx.db, season.id).length > 0) {
    throw new DemoError(
      "Sunucuda gerçek oyuncu kaydı ya da bu sezonun takım başvurusu var. Demo bunlara karışır: `/basvuru kapat` gerçek başvuruları da kapatır, **Temizle** de demo sürerken botun kanallara attığı mesajları (gerçek kayıt kartları dahil) siler. Demo yalnızca gerçek kayıt ve başvuru olmayan bir sunucuda (ör. test sunucusu) hazırlanabilir.",
    );
  }
  const settings = getGuildSettings(ctx.db, guild.id);
  const warnings: string[] = [];

  const pool = shuffle((await fetchRoleMembers(guild, sourceRoleId, NEEDED)).filter((m) => !findActiveByUser(ctx.db, guild.id, m.id)));
  if (pool.length < NEEDED) throw new DemoError(`Rolde kaydı olmayan yeterli üye bulunamadı (${pool.length}/${NEEDED}).`);
  const members = pool.slice(0, NEEDED);

  createDemo(ctx.db, guild.id, sourceRoleId, by);
  const teams: string[] = [];
  let n = 0;
  for (const [t, spec] of DEMO_TEAMS.entries()) {
    const positions = teamPositions();
    const roster: Array<{ playerId: number; role: "c1" | "c2" | "player" }> = [];
    for (let i = 0; i < TEAM_SIZE; i++) {
      const m = members[t * TEAM_SIZE + i]!;
      n += 1;
      let avatarPath = "uploads/demo/avatar-yok.png";
      try {
        const saved = await saveUploadFromUrl(ctx.config.dataDir, "demo/players", `${m.id}.png`, m.displayAvatarURL({ extension: "png", size: 256, forceStatic: true }), AVATAR_MAX_BYTES);
        avatarPath = saved.relativePath;
      } catch (err) {
        if (!(err instanceof UploadError)) throw err;
      }
      let player = null;
      for (let attempt = 0; attempt < 3 && !player; attempt++) {
        try {
          player = insertPending(ctx.db, { guildId: guild.id, discordUserId: m.id, gameName: gameNameOf(m, n), gameId: `#${randomBytes(3).toString("hex")}`, avatarPath, position: positions[i]! });
        } catch (err) {
          if (!(err instanceof DuplicateRegistrationError) || err.field !== "gameId") throw err;
        }
      }
      if (!player) throw new DemoError("Oyuncu kaydı oluşturulamadı.");
      approve(ctx.db, player.id, "demo");
      let roleAdded = false;
      if (settings.registeredRoleId && !m.roles.cache.has(settings.registeredRoleId)) {
        roleAdded = await m.roles.add(settings.registeredRoleId, "Demo lig: otomatik kayıt").then(() => true, () => false);
      }
      addDemoPlayer(ctx.db, guild.id, player.id, m.id, roleAdded);
      roster.push({ playerId: player.id, role: i === 0 ? "c1" : i === 1 ? "c2" : "player" });
    }
    const logoPath = saveDemoFile(ctx.config.dataDir, "demo/teams", `${season.id}-${t + 1}.png`, renderTeamCrest(spec));
    try {
      const app = createApplication(ctx.db, { seasonId: season.id, guildId: guild.id, name: spec.name, nameKey: teamNameKey(spec.name), logoPath, submittedBy: members[t * TEAM_SIZE]!.id, roster });
      addDemoTeam(ctx.db, guild.id, app.id);
      teams.push(spec.name);
    } catch (err) {
      if (!(err instanceof TeamNameTakenError)) throw err;
      warnings.push(`"${spec.name}" adı bu sezonda kullanılıyor; bu takım atlandı.`);
    }
  }
  if (!settings.registeredRoleId) warnings.push("Kayıtlı rolü ayarlı değil (`/ayar`); oyunculara rol verilmedi.");
  log.info("Demo hazırlandı", { guildId: guild.id, players: n, teams: teams.length, by });
  return { players: n, teams, warnings };
}
