// Takım başvuruları ve kadrolar. Tekillik kuralları veritabanı kısıtlarıyla garanti edilir:
//   - sezon içinde aktif takım adı tekil (team_applications_active_name)
//   - sezon içinde oyuncu tek takımda (team_members UNIQUE (season_id, player_id))

import type { Database } from "./index.ts";

export type TeamStatus = "pending" | "approved" | "rejected";
export type MemberRole = "c1" | "c2" | "player";

export interface TeamApplication {
  readonly id: number;
  readonly seasonId: number;
  readonly guildId: string;
  readonly name: string;
  readonly logoPath: string;
  readonly submittedBy: string;
  readonly status: TeamStatus;
  readonly roleId: string | null;
  /** Takım logosundan oluşturulan sunucu emojisi (sonuç mesajları için) */
  readonly emojiId: string | null;
  readonly staffMessageId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly rejectReason: string | null;
  readonly createdAt: string;
}

export interface RosterInput {
  readonly playerId: number;
  readonly role: MemberRole;
}

/** Kadro satırı, oyuncu bilgisiyle birlikte. */
export interface RosterEntry extends RosterInput {
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
}

interface AppRow {
  id: number;
  season_id: number;
  guild_id: string;
  name: string;
  logo_path: string;
  submitted_by: string;
  status: TeamStatus;
  role_id: string | null;
  emoji_id: string | null;
  staff_message_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  reject_reason: string | null;
  created_at: string;
}

const APP_COLUMNS =
  "id, season_id, guild_id, name, logo_path, submitted_by, status, role_id, emoji_id, staff_message_id, decided_by, decided_at, reject_reason, created_at";

function toApp(row: AppRow): TeamApplication {
  return {
    id: row.id,
    seasonId: row.season_id,
    guildId: row.guild_id,
    name: row.name,
    logoPath: row.logo_path,
    submittedBy: row.submitted_by,
    status: row.status,
    roleId: row.role_id,
    emojiId: row.emoji_id,
    staffMessageId: row.staff_message_id,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    rejectReason: row.reject_reason,
    createdAt: row.created_at,
  };
}

export class TeamNameTakenError extends Error {
  override readonly name = "TeamNameTakenError";
}

export class PlayerAlreadyInTeamError extends Error {
  override readonly name = "PlayerAlreadyInTeamError";
  readonly playerId: number;
  constructor(playerId: number) {
    super(`Oyuncu zaten bir takımda: ${playerId}`);
    this.playerId = playerId;
  }
}

export function findApplicationById(db: Database, id: number): TeamApplication | null {
  const row = db.prepare(`SELECT ${APP_COLUMNS} FROM team_applications WHERE id = ?`).get(id) as AppRow | undefined;
  return row ? toApp(row) : null;
}

export function listApplications(db: Database, seasonId: number, status?: TeamStatus): TeamApplication[] {
  const rows = (
    status
      ? db
          .prepare(`SELECT ${APP_COLUMNS} FROM team_applications WHERE season_id = ? AND status = ? ORDER BY id`)
          .all(seasonId, status)
      : db.prepare(`SELECT ${APP_COLUMNS} FROM team_applications WHERE season_id = ? ORDER BY id`).all(seasonId)
  ) as unknown as AppRow[];
  return rows.map(toApp);
}

/** Oyuncunun bu sezonda içinde bulunduğu aktif başvuru (bekleyen/onaylı) ve rolü. */
export function findActiveByPlayer(
  db: Database,
  seasonId: number,
  playerId: number,
): { application: TeamApplication; role: MemberRole } | null {
  const row = db
    .prepare(
      `SELECT a.id AS app_id, m.role
       FROM team_members m JOIN team_applications a ON a.id = m.team_application_id
       WHERE m.season_id = ? AND m.player_id = ? AND a.status IN ('pending', 'approved')`,
    )
    .get(seasonId, playerId) as { app_id: number; role: MemberRole } | undefined;
  if (!row) return null;
  return { application: findApplicationById(db, row.app_id)!, role: row.role };
}

export function getRoster(db: Database, applicationId: number): RosterEntry[] {
  const rows = db
    .prepare(
      `SELECT m.player_id, m.role, p.discord_user_id, p.game_name, p.game_id
       FROM team_members m JOIN players p ON p.id = m.player_id
       WHERE m.team_application_id = ?
       ORDER BY CASE m.role WHEN 'c1' THEN 0 WHEN 'c2' THEN 1 ELSE 2 END, p.game_name`,
    )
    .all(applicationId) as Array<{
    player_id: number;
    role: MemberRole;
    discord_user_id: string;
    game_name: string;
    game_id: string;
  }>;
  return rows.map((r) => ({
    playerId: r.player_id,
    role: r.role,
    discordUserId: r.discord_user_id,
    gameName: r.game_name,
    gameId: r.game_id,
  }));
}

export interface NewApplication {
  readonly seasonId: number;
  readonly guildId: string;
  readonly name: string;
  readonly nameKey: string;
  readonly logoPath: string;
  readonly submittedBy: string;
  readonly roster: readonly RosterInput[];
}

function mapConstraintError(
  err: unknown,
  roster: readonly RosterInput[],
  db: Database,
  seasonId: number,
  ownAppId: number | null,
): Error {
  const message = (err as Error).message;
  if (message.includes("UNIQUE constraint failed")) {
    if (message.includes("team_applications.name_key")) return new TeamNameTakenError("Takım adı bu sezonda kullanılıyor.");
    if (message.includes("team_members.season_id") || message.includes("team_members.player_id")) {
      // Hangi oyuncu çakıştı? Kadrodaki oyunculardan BAŞKA takımda olanı bul (rollback sonrası kendi kadrosu geri gelir; o sayılmaz).
      for (const m of roster) {
        const found = findActiveByPlayer(db, seasonId, m.playerId);
        if (found && found.application.id !== ownAppId) return new PlayerAlreadyInTeamError(m.playerId);
      }
      return new PlayerAlreadyInTeamError(-1);
    }
  }
  return err as Error;
}

const INSERT_MEMBER = "INSERT INTO team_members (team_application_id, season_id, player_id, role) VALUES (?, ?, ?, ?)";

export function createApplication(db: Database, input: NewApplication): TeamApplication {
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `INSERT INTO team_applications (season_id, guild_id, name, name_key, logo_path, submitted_by, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      )
      .run(input.seasonId, input.guildId, input.name, input.nameKey, input.logoPath, input.submittedBy);
    const id = Number(result.lastInsertRowid);
    const insertMember = db.prepare(INSERT_MEMBER);
    for (const m of input.roster) insertMember.run(id, input.seasonId, m.playerId, m.role);
    db.exec("COMMIT");
    return findApplicationById(db, id)!;
  } catch (err) {
    db.exec("ROLLBACK");
    throw mapConstraintError(err, input.roster, db, input.seasonId, null);
  }
}

export interface ApplicationUpdate {
  readonly name: string;
  readonly nameKey: string;
  /** undefined → logo değişmez */
  readonly logoPath?: string;
  readonly roster: readonly RosterInput[];
}

/** Yalnızca bekleyen başvuru güncellenir. Kadro tamamen değiştirilir. */
export function updateApplication(db: Database, id: number, update: ApplicationUpdate): boolean {
  const app = findApplicationById(db, id);
  if (!app || app.status !== "pending") return false;

  db.exec("BEGIN");
  try {
    db.prepare(
      `UPDATE team_applications
       SET name = ?, name_key = ?, logo_path = COALESCE(?, logo_path), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`,
    ).run(update.name, update.nameKey, update.logoPath ?? null, id);
    db.prepare("DELETE FROM team_members WHERE team_application_id = ?").run(id);
    const insertMember = db.prepare(INSERT_MEMBER);
    for (const m of update.roster) insertMember.run(id, app.seasonId, m.playerId, m.role);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw mapConstraintError(err, update.roster, db, app.seasonId, id);
  }
}

export interface TeamIdentityUpdate {
  readonly name: string;
  readonly nameKey: string;
  /** undefined → logo değişmez */
  readonly logoPath?: string;
}

/** Ad ve/veya logo değişikliği (yetkili işlemi). Bekleyen veya onaylı takım; kadro ve durum değişmez. Ad çakışırsa TeamNameTakenError. */
export function updateTeamIdentity(db: Database, id: number, update: TeamIdentityUpdate): boolean {
  const app = findApplicationById(db, id);
  if (!app || app.status === "rejected") return false;
  try {
    const r = db
      .prepare(
        `UPDATE team_applications
         SET name = ?, name_key = ?, logo_path = COALESCE(?, logo_path), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status != 'rejected'`,
      )
      .run(update.name, update.nameKey, update.logoPath ?? null, id);
    return r.changes > 0;
  } catch (err) {
    throw mapConstraintError(err, [], db, app.seasonId, id);
  }
}

/** Kadroyu tamamen değiştirir (yetkili işlemi). Bekleyen veya onaylı başvuru; durum, ad ve logo değişmez. */
export function replaceRoster(db: Database, id: number, roster: readonly RosterInput[]): boolean {
  const app = findApplicationById(db, id);
  if (!app || app.status === "rejected") return false;

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM team_members WHERE team_application_id = ?").run(id);
    const insertMember = db.prepare(INSERT_MEMBER);
    for (const m of roster) insertMember.run(id, app.seasonId, m.playerId, m.role);
    db.prepare("UPDATE team_applications SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(id);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw mapConstraintError(err, roster, db, app.seasonId, id);
  }
}

export function setTeamStaffMessageId(db: Database, id: number, staffMessageId: string): void {
  db.prepare(
    "UPDATE team_applications SET staff_message_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
  ).run(staffMessageId, id);
}

/** Yalnızca 'pending' → 'approved'. Eşzamanlı ikinci onay false alır. */
export function approveApplication(db: Database, id: number, decidedBy: string): boolean {
  const result = db
    .prepare(
      `UPDATE team_applications
       SET status = 'approved', decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending'`,
    )
    .run(decidedBy, id);
  return result.changes === 1;
}

export function setTeamEmojiId(db: Database, id: number, emojiId: string | null): void {
  db.prepare("UPDATE team_applications SET emoji_id = ? WHERE id = ?").run(emojiId, id);
}

export function setTeamRoleId(db: Database, id: number, roleId: string): void {
  db.prepare("UPDATE team_applications SET role_id = ? WHERE id = ?").run(roleId, id);
}

/** Yalnızca 'pending' → 'rejected'. Kadro snapshot'a yazılır ve oyuncular serbest bırakılır (satırlar silinir). */
export function rejectApplication(db: Database, id: number, decidedBy: string, reason: string): boolean {
  const roster = getRoster(db, id);
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `UPDATE team_applications
         SET status = 'rejected', decided_by = ?, reject_reason = ?, roster_snapshot = ?,
             decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'pending'`,
      )
      .run(decidedBy, reason, JSON.stringify(roster), id);
    if (result.changes !== 1) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare("DELETE FROM team_members WHERE team_application_id = ?").run(id);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
