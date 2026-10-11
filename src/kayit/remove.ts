// Kaydı silme (yetkili, kullanıcı isteği 2026-10-09): oyuncu veritabanından çıkar ama eski maçları/istatistikleri bozulmasın
// diye satır silinmez; kayıt "silindi" olarak kapanır (status 'rejected'). Böylece Discord hesabı ve oyun ID'si serbest kalır,
// kişi sonra başvuruyla yeniden girebilir. Takımdaki oyuncu silinmez: önce fesih (varsayılan; istatistikler sahipsiz kalmasın).

import type { Database } from "../db/index.ts";
import type { Player } from "../db/players.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { findActiveByPlayer } from "../db/teams.ts";
import { findPendingTransferByPlayer } from "../db/transfers.ts";

/** Silmeyi engelleyen durumlar (boşsa silinebilir). (veritabanı okur, yazmaz) */
export function removalProblems(db: Database, player: Player): string[] {
  const problems: string[] = [];
  const season = getCurrentSeason(db, player.guildId);
  if (season) {
    const team = findActiveByPlayer(db, season.id, player.id);
    if (team) {
      problems.push(
        team.role === "player"
          ? `**${team.application.name}** kadrosunda. Önce **Zorunlu Fesih** ile kadrodan çıkar.`
          : `**${team.application.name}** takımının kaptanı (${team.role.toUpperCase()}). Önce **Takım Kadrosu Düzenle** ile kaptanlığı başkasına ver ve kadrodan çıkar.`,
      );
    }
  }
  if (findPendingTransferByPlayer(db, player.id)) problems.push("Bekleyen bir transfer talebi var. Önce onu reddet ya da iptal ettir.");
  const busy = db
    .prepare(
      `SELECT t.name FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
       WHERE e.player_id = ? AND t.status = 'running'`,
    )
    .all(player.id) as { name: string }[];
  for (const t of busy) problems.push(`**${t.name}** 1v1 turnuvasında (kura çekilmiş). Turnuva bitmeden silinemez.`);
  return problems;
}

/**
 * Kaydı kapatır: kurası çekilmemiş (açık ya da kapalı) turnuvalardan çıkarır, bekleyen isim/ID talebini siler, kaydı "silindi" yapar. Tek işlem.
 * Döner: kaydı kapandı mı (başkası aynı anda sildiyse false) ve çıkarıldığı açık turnuvalar.
 */
export function removeRegistration(db: Database, playerId: number, by: string): { removed: boolean; tournamentIds: number[] } {
  db.exec("BEGIN IMMEDIATE");
  try {
    const open = db
      .prepare(
        `SELECT e.tournament_id AS id FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
         WHERE e.player_id = ? AND t.status IN ('open', 'closed')`,
      )
      .all(playerId) as { id: number }[];
    const r = db
      .prepare(
        `UPDATE players SET status = 'rejected', reject_reason = 'Kayıt yetkili tarafından silindi', decided_by = ?,
           decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status IN ('pending', 'approved')`,
      )
      .run(by, playerId);
    if (r.changes !== 1) {
      db.exec("ROLLBACK");
      return { removed: false, tournamentIds: [] };
    }
    for (const t of open) db.prepare("DELETE FROM tournament_entries WHERE tournament_id = ? AND player_id = ?").run(t.id, playerId);
    db.prepare("DELETE FROM identity_requests WHERE player_id = ? AND status = 'pending'").run(playerId);
    db.exec("COMMIT");
    return { removed: true, tournamentIds: open.map((t) => t.id) };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
