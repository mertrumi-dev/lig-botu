// ELO matematiği ve mod tanımları (saf). İki sistem (kullanıcı kararı 2026-09-21): ELO = solo kuyruk 4v4 (eski adı "Rush"; iç anahtar
// hâlâ `rush`); Ranked = 1v1–4v4 lobi eşleşmesi (FACEIT usulü). Kanalları, sonuçları, cezaları ayrıdır. PUAN ORTAKTIR (kullanıcı kararı
// 2026-09-26: "elo ve rank puanı aynı olacak, eş ilerleyecekler"): her maç tek puanı (`RATING_MODE` satırı) değiştirir. Formül:
//   takım gücü = oyuncuların ortalaması; beklenti E = 1 / (1 + 10^((rakip − takım) / 400)); kazanan 1, kaybeden 0;
//   oyuncu değişimi = K × (S − E); K = 32, ilk PLACEMENT_MATCHES maçta 48 (yerleşme). Herkes 1000'den başlar.
// Seviyeler FACEIT usulü 1–10 (eşikler sabit).

export type EloMode = "rush" | "r1v1" | "r2v2" | "r3v3" | "r4v4";
export type Team = "red" | "blue";
export type Position = "gk" | "fw";

export const START_RATING = 1000;
export const K_FACTOR = 32;
export const K_PLACEMENT = 48;
export const PLACEMENT_MATCHES = 10;
/** Tüm modların ortak puanı `elo_ratings` tablosunda bu modun satırında tutulur. */
export const RATING_MODE = "rush" satisfies EloMode;
/** ELO kuyruğu: en fazla 8 kişi, maç için tam 2 kaleci. */
export const RUSH_SIZE = 8;
export const RUSH_GOALKEEPERS = 2;
/** Kuyrukta hareketsiz kalma süresi (düşürülür). */
export const QUEUE_IDLE_MS = 60 * 60 * 1000;
/** Sonuç bildirildikten sonra itiraz gelmezse kesinleşme süresi. */
export const REPORT_AUTO_FINAL_MS = 10 * 60 * 1000;
/** Rakip takımdan bu kadar onay gelirse hemen kesinleşir. */
export const CONFIRMS_TO_FINAL = 2;
/** Lobide bekleme (TYL kuralı) — maç kartında hatırlatılır. */
export const LOBBY_WAIT_MIN = 10;
/** Ranked: eşleşme ararken kabul edilen puan farkı (başta), dakikada bir genişler. */
export const MATCH_RANGE_START = 150;
export const MATCH_RANGE_STEP = 100;
export const MATCH_RANGE_MAX = 1000;

/**
 * Modlar. `scrim` = "Hazırlık Maçı" (kullanıcı kararı 2026-10-05: "4v4 ranked puan vermesin, hazırlık maçı olacak, kanalı ayrı"):
 * 4v4 lobi eşleşmesi PUANSIZDIR (ortak puanı değiştirmez), Ranked paneli/liderliğinde yer almaz ve tek kanaldan (Hazırlık Maçı
 * kanalı: panel, lobi kartları, maç konuları, sonuçlar) yürür. Lobi/eşleşme/ceza/yasak akışı Ranked ile ortak. Buton ve başlıklarda
 * `label`, kısa yerlerde `short` kullanılır.
 */
/**
 * Maç süresi (kullanıcı kararı 2026-09-26): ELO 7 dk tek yarı; Ranked 1v1 2×3, 2v2 2×4, 3v3 2×5, 4v4 2×7 dk. Hepsinde beraberlikte
 * altın gol (sonuç formu beraberlik kabul etmez).
 */
export const MODES: Record<EloMode, { readonly label: string; readonly short: string; readonly teamSize: number; readonly ranked: boolean; readonly halves: number; readonly halfMin: number; readonly scrim?: true }> = {
  rush: { label: "ELO (4v4)", short: "ELO", teamSize: 4, ranked: false, halves: 1, halfMin: 7 },
  r1v1: { label: "Ranked 1v1", short: "1v1", teamSize: 1, ranked: true, halves: 2, halfMin: 3 },
  r2v2: { label: "Ranked 2v2", short: "2v2", teamSize: 2, ranked: true, halves: 2, halfMin: 4 },
  r3v3: { label: "Ranked 3v3", short: "3v3", teamSize: 3, ranked: true, halves: 2, halfMin: 5 },
  r4v4: { label: "Hazırlık Maçı (4v4)", short: "Hazırlık Maçı", teamSize: 4, ranked: true, halves: 2, halfMin: 7, scrim: true },
};

/** "7 dk tek yarı" / "2 yarı × 4 dk". */
export function durationText(mode: EloMode): string {
  const m = MODES[mode];
  return m.halves === 1 ? `${m.halfMin} dk tek yarı` : `${m.halves} yarı × ${m.halfMin} dk`;
}

/** Oda adı maça özel ve numaralı (aynı anda birden çok maç olunca lobiler karışmasın): "TYL #12". */
export function roomName(matchId: number): string {
  return `TYL #${matchId}`;
}

/** Oda kurucunun odayı kurması için süre; kurmazsa ceza. */
export const HOST_SETUP_MIN = 5;
/** Eşleşme bulunduktan sonra odaya gelmek için tanınan süre; sonrasında yetkili ceza verebilir. */
export const SHOW_UP_MIN = 10;
/** Puanlı Ranked modları (Ranked paneli, liderlik, /rank). */
export const RANKED_MODES: readonly EloMode[] = ["r1v1", "r2v2", "r3v3"];
/** Hazırlık Maçı: puansız 4v4 lobi eşleşmesi, kendi kanalı. */
export const SCRIM_MODE = "r4v4" satisfies EloMode;
/** Lobi kurulan (eşleşme aranan) tüm modlar. */
export const LOBBY_MODES: readonly EloMode[] = [...RANKED_MODES, SCRIM_MODE];
export const ALL_MODES: readonly EloMode[] = ["rush", ...LOBBY_MODES];

/** Görsel/altbilgi etiketi: "ELO", "Ranked" ya da "Hazırlık Maçı". */
export function groupLabel(mode: EloMode): string {
  return MODES[mode].scrim ? "Hazırlık Maçı" : SYSTEMS[systemOf(mode)].label;
}

/** Maç ortak puanı değiştirir mi (Hazırlık Maçı değiştirmez). */
export function isRated(mode: EloMode): boolean {
  return MODES[mode].scrim !== true;
}

export function isEloMode(raw: string | undefined): raw is EloMode {
  return raw !== undefined && raw in MODES;
}

/** Sistemler: `elo` (solo kuyruk) ve `ranked` (lobi modları). Her sistemin kendi kanalları, sonuç/liderlik mesajları, cezası ve sezonu vardır. */
export type EloSystem = "elo" | "ranked";
export const SYSTEMS: Record<EloSystem, { readonly label: string; readonly emoji: string; readonly modes: readonly EloMode[] }> = {
  elo: { label: "ELO", emoji: "⚡", modes: ["rush"] },
  ranked: { label: "Ranked", emoji: "🎯", modes: RANKED_MODES },
};
export const SYSTEM_KEYS: readonly EloSystem[] = ["elo", "ranked"];
export function systemOf(mode: EloMode): EloSystem {
  return MODES[mode].ranked ? "ranked" : "elo";
}
export function isEloSystem(raw: string | undefined): raw is EloSystem {
  return raw === "elo" || raw === "ranked";
}

export function expectedScore(team: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - team) / 400));
}

export interface RatedPlayer {
  readonly playerId: number;
  readonly rating: number;
  /** Bu modda oynanmış maç sayısı (yerleşme K'sı için) */
  readonly matches: number;
}

export function average(players: readonly RatedPlayer[]): number {
  return players.length === 0 ? START_RATING : players.reduce((s, p) => s + p.rating, 0) / players.length;
}

export function kFor(matches: number): number {
  return matches < PLACEMENT_MATCHES ? K_PLACEMENT : K_FACTOR;
}

/** Maç sonrası her oyuncunun değişimi (tam sayı, en az ±1). */
export function ratingDeltas(red: readonly RatedPlayer[], blue: readonly RatedPlayer[], winner: Team): Map<number, number> {
  const redAvg = average(red);
  const blueAvg = average(blue);
  const eRed = expectedScore(redAvg, blueAvg);
  const eBlue = 1 - eRed;
  const out = new Map<number, number>();
  for (const p of red) out.set(p.playerId, signed(kFor(p.matches) * ((winner === "red" ? 1 : 0) - eRed)));
  for (const p of blue) out.set(p.playerId, signed(kFor(p.matches) * ((winner === "blue" ? 1 : 0) - eBlue)));
  return out;
}

function signed(delta: number): number {
  const r = Math.round(delta);
  if (r === 0) return delta > 0 ? 1 : -1;
  return r;
}

/** FACEIT usulü seviye 1–10. */
export const LEVEL_THRESHOLDS: readonly number[] = [0, 801, 901, 976, 1051, 1126, 1201, 1301, 1401, 1551];
export function levelFor(rating: number): number {
  let level = 1;
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) if (rating >= LEVEL_THRESHOLDS[i]!) level = i + 1;
  return level;
}
export function levelBadge(rating: number): string {
  return `Lv${levelFor(rating)}`;
}

/**
 * ELO takım kurma: 8 oyuncu (2 kaleci) → ELO toplamları en yakın iki takım, her takımda tam 1 kaleci. 6 hücumcunun 3'lü
 * kombinasyonları (20) × kaleci ataması (2) denenir; en küçük fark seçilir. (saf)
 */
export function balancedTeams(players: readonly (RatedPlayer & { readonly position: Position })[]): { red: number[]; blue: number[] } {
  const gks = players.filter((p) => p.position === "gk");
  const fws = players.filter((p) => p.position === "fw");
  if (gks.length !== RUSH_GOALKEEPERS || players.length !== RUSH_SIZE) throw new Error("ELO takımı için 8 oyuncu ve tam 2 kaleci gerekir");
  const sum = (ids: readonly number[]) => ids.reduce((s, id) => s + (players.find((p) => p.playerId === id)?.rating ?? 0), 0);
  let best: { red: number[]; blue: number[]; diff: number } | null = null;
  const n = fws.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    if (bitCount(mask) !== n / 2) continue;
    const a = fws.filter((_, i) => mask & (1 << i)).map((p) => p.playerId);
    const b = fws.filter((_, i) => !(mask & (1 << i))).map((p) => p.playerId);
    const g0 = gks[0]!.playerId;
    const g1id = gks[1]!.playerId;
    for (const [g1, g2] of [[g0, g1id], [g1id, g0]] as const) {
      const red: number[] = [g1, ...a];
      const blue: number[] = [g2, ...b];
      const diff = Math.abs(sum(red) - sum(blue));
      if (!best || diff < best.diff) best = { red, blue, diff };
    }
  }
  return { red: best!.red, blue: best!.blue };
}

function bitCount(n: number): number {
  let c = 0;
  while (n) {
    c += n & 1;
    n >>= 1;
  }
  return c;
}

/** Ranked eşleşme aralığı: aramaya başlayalı kaç dakika olduğuna göre genişler. */
export function matchRange(searchingMinutes: number): number {
  return Math.min(MATCH_RANGE_MAX, MATCH_RANGE_START + Math.floor(searchingMinutes) * MATCH_RANGE_STEP);
}
