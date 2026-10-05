// "Rakip gelmedi" talepleri: maç saatinden NOSHOW_WAIT_MS (10 dk) sonra kaptan oda ekran görüntüsüyle açar; rakip "Geldik / İtiraz" diyebilir;
// yetkili onaylarsa rakip hükmen (3-0) kaybeder (gelmeyenin hükmen hakkı düşer), reddederse maç normal devam eder. Maç başına tek açık talep (UNIQUE).

import type { Database } from "./index.ts";

export type NoShowStatus = "open" | "approved" | "rejected";

export interface NoShowClaim {
  readonly id: number;
  readonly matchId: number;
  readonly leagueId: number;
  readonly claimantTeamId: number;
  readonly claimedBy: string;
  readonly screenshotPath: string;
  readonly note: string | null;
  readonly status: NoShowStatus;
  readonly opponentResponse: string | null;
  readonly opponentUser: string | null;
  readonly messageId: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly createdAt: string;
}

interface Row {
  id: number;
  match_id: number;
  league_id: number;
  claimant_team_id: number;
  claimed_by: string;
  screenshot_path: string;
  note: string | null;
  status: NoShowStatus;
  opponent_response: string | null;
  opponent_user: string | null;
  message_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

const COLUMNS = "id, match_id, league_id, claimant_team_id, claimed_by, screenshot_path, note, status, opponent_response, opponent_user, message_id, decided_by, decided_at, created_at";

function toClaim(r: Row): NoShowClaim {
  return {
    id: r.id,
    matchId: r.match_id,
    leagueId: r.league_id,
    claimantTeamId: r.claimant_team_id,
    claimedBy: r.claimed_by,
    screenshotPath: r.screenshot_path,
    note: r.note,
    status: r.status,
    opponentResponse: r.opponent_response,
    opponentUser: r.opponent_user,
    messageId: r.message_id,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
  };
}

export class NoShowExistsError extends Error {
  override readonly name = "NoShowExistsError";
}

export function findClaimById(db: Database, id: number): NoShowClaim | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM noshow_claims WHERE id = ?`).get(id) as Row | undefined;
  return row ? toClaim(row) : null;
}

export function findOpenClaimByMatch(db: Database, matchId: number): NoShowClaim | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM noshow_claims WHERE match_id = ? AND status = 'open'`).get(matchId) as Row | undefined;
  return row ? toClaim(row) : null;
}

export function createClaim(db: Database, input: { matchId: number; leagueId: number; claimantTeamId: number; claimedBy: string; screenshotPath: string; note: string | null }): NoShowClaim {
  try {
    const r = db
      .prepare("INSERT INTO noshow_claims (match_id, league_id, claimant_team_id, claimed_by, screenshot_path, note) VALUES (?, ?, ?, ?, ?, ?)")
      .run(input.matchId, input.leagueId, input.claimantTeamId, input.claimedBy, input.screenshotPath, input.note);
    return findClaimById(db, Number(r.lastInsertRowid))!;
  } catch (err) {
    if ((err as Error).message.includes("UNIQUE constraint failed")) throw new NoShowExistsError("Bu maç için zaten açık bir 'rakip gelmedi' talebi var.");
    throw err;
  }
}

export function setClaimMessage(db: Database, id: number, messageId: string): void {
  db.prepare("UPDATE noshow_claims SET message_id = ? WHERE id = ?").run(messageId, id);
}

/** Rakip kaptan "Geldik / İtiraz" (yalnızca açık talepte, bir kez). */
export function contestClaim(db: Database, id: number, by: string): boolean {
  const r = db
    .prepare("UPDATE noshow_claims SET opponent_response = 'contest', opponent_user = ? WHERE id = ? AND status = 'open' AND opponent_response IS NULL")
    .run(by, id);
  return r.changes === 1;
}

/** Yetkili kararı (bir kez). */
export function decideClaim(db: Database, id: number, by: string, status: Exclude<NoShowStatus, "open">): boolean {
  const r = db
    .prepare(`UPDATE noshow_claims SET status = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'open'`)
    .run(status, by, id);
  return r.changes === 1;
}
