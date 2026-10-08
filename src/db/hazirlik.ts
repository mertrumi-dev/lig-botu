// Hazırlık Maçı veritabanı (kullanıcı isteği 2026-10-08): rakip arama ve eşleşme. Lobi, puan, sonuç YOK.
// Akış: biri takım adını yazıp aramaya başlar → başka biri ararken bekleyen en eski arama varsa ikisi tek işlemde eşleşir.
// Kişi başına ve takım adı başına tek açık arama (unique index). Kayıtlar oyuncu kaydına bağlı değildir (Discord kullanıcı ID'si).

import type { Database } from "./index.ts";

/** Kullanıcıya gösterilecek beklenen hata (ör. "zaten arıyorsun"). */
export class HzError extends Error {}

export type SearchStatus = "searching" | "matched" | "cancelled" | "expired";

export interface ScrimSearch {
  readonly id: number;
  readonly guildId: string;
  readonly userId: string;
  readonly teamName: string;
  readonly status: SearchStatus;
  readonly messageId: string | null;
  readonly matchId: number | null;
  readonly createdAt: string;
}

export interface ScrimMatch {
  readonly id: number;
  readonly guildId: string;
  /** Bekleyen (ilk arayan) taraf: odayı o kurar */
  readonly host: ScrimSearch;
  /** Sonradan arayıp eşleşen taraf */
  readonly guest: ScrimSearch;
  readonly password: string;
  readonly status: "open" | "closed";
  readonly messageId: string | null;
  readonly threadId: string | null;
  readonly createdAt: string;
}

/** Takım adı en fazla bu kadar karakter (görsel ve konu adı için). */
export const TEAM_NAME_MAX = 32;

/** Takım adının karşılaştırma anahtarı: büyük/küçük harf ve fazla boşluk yok sayılır. (saf) */
export function teamKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}

/** Görünecek takım adı: boşluklar sadeleşir, Discord etiketi/biçimlendirmesi taşımaz. (saf) */
export function cleanTeamName(raw: string): string {
  return raw
    .replace(/[@#<>*_~`|\\]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, TEAM_NAME_MAX);
}

interface SearchRow {
  id: number;
  guild_id: string;
  user_id: string;
  team_name: string;
  status: SearchStatus;
  message_id: string | null;
  match_id: number | null;
  created_at: string;
}

const toSearch = (r: SearchRow): ScrimSearch => ({
  id: r.id,
  guildId: r.guild_id,
  userId: r.user_id,
  teamName: r.team_name,
  status: r.status,
  messageId: r.message_id,
  matchId: r.match_id,
  createdAt: r.created_at,
});

export function findSearch(db: Database, id: number): ScrimSearch | null {
  const r = db.prepare("SELECT * FROM scrim_searches WHERE id = ?").get(id) as SearchRow | undefined;
  return r ? toSearch(r) : null;
}

export function openSearchOf(db: Database, guildId: string, userId: string): ScrimSearch | null {
  const r = db.prepare("SELECT * FROM scrim_searches WHERE guild_id = ? AND user_id = ? AND status = 'searching'").get(guildId, userId) as SearchRow | undefined;
  return r ? toSearch(r) : null;
}

export function listOpenSearches(db: Database, guildId: string): ScrimSearch[] {
  return (db.prepare("SELECT * FROM scrim_searches WHERE guild_id = ? AND status = 'searching' ORDER BY id").all(guildId) as unknown as SearchRow[]).map(toSearch);
}

/** Açık maçlarda kullanılmayan 2 haneli şifre (10-99). */
export function pickPassword(db: Database, guildId: string, random: () => number = Math.random): string {
  const used = new Set((db.prepare("SELECT password FROM scrim_matches WHERE guild_id = ? AND status = 'open'").all(guildId) as Array<{ password: string }>).map((r) => r.password));
  for (let i = 0; i < 100; i++) {
    const pw = String(10 + Math.floor(random() * 90));
    if (!used.has(pw)) return pw;
  }
  for (let n = 10; n <= 99; n++) if (!used.has(String(n))) return String(n);
  return String(10 + Math.floor(random() * 90));
}

export type StartResult = { readonly kind: "searching"; readonly search: ScrimSearch } | { readonly kind: "matched"; readonly match: ScrimMatch };

/**
 * Arama başlatır. Bekleyen başka bir arama varsa (en eski; aynı kişi / aynı takım adı değil) ikisi aynı işlemde eşleşir.
 * Hata: kişinin açık araması var ya da aynı adla açık arama var.
 */
export function startSearch(db: Database, guildId: string, userId: string, rawTeamName: string, random: () => number = Math.random): StartResult {
  const teamName = cleanTeamName(rawTeamName);
  if (teamName.length < 2) throw new HzError("Takım adı en az 2 karakter olmalı.");
  const key = teamKey(teamName);
  db.exec("BEGIN IMMEDIATE");
  try {
    if (openSearchOf(db, guildId, userId)) throw new HzError("Zaten rakip arıyorsun; önce aramanı durdur.");
    if (db.prepare("SELECT 1 FROM scrim_searches WHERE guild_id = ? AND team_key = ? AND status = 'searching'").get(guildId, key))
      throw new HzError(`**${teamName}** adıyla zaten rakip aranıyor.`);
    const id = Number(db.prepare("INSERT INTO scrim_searches (guild_id, user_id, team_name, team_key) VALUES (?, ?, ?, ?)").run(guildId, userId, teamName, key).lastInsertRowid);
    const waiting = db
      .prepare("SELECT id FROM scrim_searches WHERE guild_id = ? AND status = 'searching' AND id <> ? AND user_id <> ? AND team_key <> ? ORDER BY id LIMIT 1")
      .get(guildId, id, userId, key) as { id: number } | undefined;
    if (!waiting) {
      db.exec("COMMIT");
      return { kind: "searching", search: findSearch(db, id)! };
    }
    const matchId = Number(
      db.prepare("INSERT INTO scrim_matches (guild_id, host_search_id, guest_search_id, password) VALUES (?, ?, ?, ?)").run(guildId, waiting.id, id, pickPassword(db, guildId, random)).lastInsertRowid,
    );
    db.prepare("UPDATE scrim_searches SET status = 'matched', match_id = ?, ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id IN (?, ?)").run(matchId, waiting.id, id);
    db.exec("COMMIT");
    return { kind: "matched", match: findMatch(db, matchId)! };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setSearchMessage(db: Database, searchId: number, messageId: string): void {
  db.prepare("UPDATE scrim_searches SET message_id = ? WHERE id = ?").run(messageId, searchId);
}

/** Aramayı durdurur (yalnızca hâlâ arıyorsa). Durdurulduysa arama döner. */
export function cancelSearch(db: Database, searchId: number): ScrimSearch | null {
  const r = db.prepare("UPDATE scrim_searches SET status = 'cancelled', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'searching'").run(searchId);
  return r.changes > 0 ? findSearch(db, searchId) : null;
}

/** `before`dan önce başlamış, hâlâ eşleşmemiş aramalar düşer. Düşenler döner. */
export function expireSearches(db: Database, before: Date): ScrimSearch[] {
  const rows = db.prepare("SELECT * FROM scrim_searches WHERE status = 'searching' AND created_at < ?").all(before.toISOString()) as unknown as SearchRow[];
  const upd = db.prepare("UPDATE scrim_searches SET status = 'expired', ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'searching'");
  return rows.filter((r) => upd.run(r.id).changes > 0).map((r) => toSearch({ ...r, status: "expired" }));
}

// ---------------------------------------------------------------- Eşleşmeler

interface MatchRow {
  id: number;
  guild_id: string;
  host_search_id: number;
  guest_search_id: number;
  password: string;
  status: "open" | "closed";
  message_id: string | null;
  thread_id: string | null;
  created_at: string;
}

function toMatch(db: Database, r: MatchRow): ScrimMatch {
  return {
    id: r.id,
    guildId: r.guild_id,
    host: findSearch(db, r.host_search_id)!,
    guest: findSearch(db, r.guest_search_id)!,
    password: r.password,
    status: r.status,
    messageId: r.message_id,
    threadId: r.thread_id,
    createdAt: r.created_at,
  };
}

export function findMatch(db: Database, id: number): ScrimMatch | null {
  const r = db.prepare("SELECT * FROM scrim_matches WHERE id = ?").get(id) as MatchRow | undefined;
  return r ? toMatch(db, r) : null;
}

export function setMatchMessage(db: Database, matchId: number, messageId: string | null, threadId: string | null): void {
  db.prepare("UPDATE scrim_matches SET message_id = ?, thread_id = ? WHERE id = ?").run(messageId, threadId, matchId);
}

/** Maçı kapatır (yalnızca açıksa). Kapatıldıysa true. */
export function closeMatch(db: Database, matchId: number, by: string): boolean {
  return db.prepare("UPDATE scrim_matches SET status = 'closed', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), closed_by = ? WHERE id = ? AND status = 'open'").run(by, matchId).changes > 0;
}

/** `before`dan önce eşleşmiş, hâlâ açık maçlar ("Maç Bitti"ye basılmamış). */
export function staleOpenMatches(db: Database, before: Date): ScrimMatch[] {
  return (db.prepare("SELECT * FROM scrim_matches WHERE status = 'open' AND created_at < ?").all(before.toISOString()) as unknown as MatchRow[]).map((r) => toMatch(db, r));
}

/** Maçın iki tarafından biri mi. (saf) */
export function isMatchSide(m: ScrimMatch, userId: string): boolean {
  return m.host.userId === userId || m.guest.userId === userId;
}
