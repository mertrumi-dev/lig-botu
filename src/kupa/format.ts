// Kupa formatı ve turnuva mantığı (saf; Discord'a ve veritabanına bağımlı değil). UCL usulü:
//   grup aşaması (lig usulü, tek maç ya da rövanşlı) → her gruptan ilk K + en iyi (K+1).'lerden E takım → eleme.
//   Eleme turları rövanşlı (toplam skor), final tek maç. Penaltı yok: Mamoball'da eşleşmeyi bitiren maç altın golle biter,
//   o yüzden toplamı eşitleyen skor bildirilemez. Eşitlik yalnızca bitirici maç bildirilmeden
//   (0-0) ya da hükmenle kalırsa turu geçeni yetkili seçer.
//   İlk eleme kurası: üst yarı (grup birincileri, sonra en iyi ikinciler …) alt yarıyla eşleşir, aynı gruptan iki takım
//   mümkünse karşılaşmaz; rövanş üst yarıdaki takımın evinde. Sonraki turlar ağaçtan: 1. eşleşmenin galibi 2.'ninkiyle …

import { generateDoubleRoundRobin } from "../lig/fixture.ts";
import { computeStandings, type MatchResult, type StandingRow } from "../lig/standings.ts";

export type CupKind = "ucl" | "uel" | "ukl";
export type CupStage = "group" | "r16" | "qf" | "sf" | "final";
export type KnockoutStage = Exclude<CupStage, "group">;

export const CUP_KINDS: readonly CupKind[] = ["ucl", "uel", "ukl"];

export const CUPS: Record<CupKind, { readonly short: string; readonly name: string }> = {
  ucl: { short: "UCL", name: "Şampiyonlar Ligi" },
  uel: { short: "UEL", name: "Avrupa Ligi" },
  ukl: { short: "UKL", name: "Konferans Ligi" },
};

export const STAGE_LABEL: Record<CupStage, string> = {
  group: "Grup Aşaması",
  r16: "Son 16",
  qf: "Çeyrek Final",
  sf: "Yarı Final",
  final: "Final",
};

/** Eleme turuna giren takım sayısı → tur. */
const STAGE_BY_TEAMS: ReadonlyMap<number, KnockoutStage> = new Map([
  [16, "r16"],
  [8, "qf"],
  [4, "sf"],
  [2, "final"],
]);
const NEXT_STAGE: Record<KnockoutStage, KnockoutStage | null> = { r16: "qf", qf: "sf", sf: "final", final: null };

export const knockoutStageFor = (teams: number): KnockoutStage | null => STAGE_BY_TEAMS.get(teams) ?? null;
export const nextStage = (s: KnockoutStage): KnockoutStage | null => NEXT_STAGE[s];
/** Final tek maç; diğer eleme turları rövanşlı. */
export const legsOf = (s: KnockoutStage): 1 | 2 => (s === "final" ? 1 : 2);

export const GROUP_COUNT_MAX = 8;
export const GROUP_SIZE_MIN = 2;
export const GROUP_SIZE_MAX = 8;

export const groupLetter = (n: number) => String.fromCharCode(64 + n); // 1 → A

export interface CupFormat {
  readonly groupCount: number;
  readonly groupSize: number;
  readonly groupLegs: 1 | 2;
  /** Her gruptan doğrudan çıkan takım sayısı (ilk K) */
  readonly advancePerGroup: number;
  /** En iyi (K+1). sıradakilerden çıkan takım sayısı */
  readonly bestExtra: number;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function int(raw: string): number | null {
  const t = raw.trim();
  return /^\d{1,2}$/.test(t) ? Number.parseInt(t, 10) : null;
}

/** Format formundaki sayıları doğrular; toplam çıkan takım 2/4/8/16 olmalı. */
export function validateFormat(raw: { groupCount: string; groupSize: string; advance: string; bestExtra: string; legs: 1 | 2 }): Result<CupFormat> {
  const g = int(raw.groupCount);
  const s = int(raw.groupSize);
  const k = int(raw.advance);
  const e = raw.bestExtra.trim() === "" ? 0 : int(raw.bestExtra);
  if (g === null || g < 1 || g > GROUP_COUNT_MAX) return { ok: false, error: `Grup sayısı 1 ile ${GROUP_COUNT_MAX} arasında olmalı.` };
  if (s === null || s < GROUP_SIZE_MIN || s > GROUP_SIZE_MAX) return { ok: false, error: `Grup başına takım ${GROUP_SIZE_MIN} ile ${GROUP_SIZE_MAX} arasında olmalı.` };
  if (k === null || k < 1 || k >= s) return { ok: false, error: `Her gruptan çıkan takım 1 ile ${s - 1} arasında olmalı (grupta ${s} takım var).` };
  if (e === null || e < 0) return { ok: false, error: "En iyi sıradakiler sayısı 0 ya da pozitif bir sayı olmalı." };
  if (e > 0 && e >= g) return { ok: false, error: `En iyi ${k + 1}.'lerden en fazla ${g - 1} takım çıkabilir (${g} grup var; hepsi çıkacaksa her gruptan ${k + 1} yaz).` };
  const total = g * k + e;
  if (!knockoutStageFor(total)) {
    return { ok: false, error: `Elemeye ${total} takım çıkıyor (${g} grup × ${k}${e > 0 ? ` + ${e}` : ""}). Toplam 2 (final), 4 (yarı final), 8 (çeyrek final) ya da 16 (son 16) olmalı.` };
  }
  return { ok: true, value: { groupCount: g, groupSize: s, groupLegs: raw.legs, advancePerGroup: k, bestExtra: e } };
}

export const teamsNeeded = (f: CupFormat) => f.groupCount * f.groupSize;
export const qualifierCount = (f: CupFormat) => f.groupCount * f.advancePerGroup + f.bestExtra;
export const firstKnockoutStage = (f: CupFormat): KnockoutStage => knockoutStageFor(qualifierCount(f))!;

/** "4 grup × 4 takım · rövanşlı · ilk 2 + en iyi 0 → Çeyrek Final" gibi kısa özet. */
export function formatSummary(f: CupFormat): string {
  const extra = f.bestExtra > 0 ? ` + en iyi ${f.bestExtra} ${f.advancePerGroup + 1}.` : "";
  return `${f.groupCount} grup × ${f.groupSize} takım · grup maçları ${f.groupLegs === 2 ? "rövanşlı" : "tek maç"} · her gruptan ilk ${f.advancePerGroup}${extra} → ${qualifierCount(f)} takım, ${STAGE_LABEL[firstKnockoutStage(f)]}`;
}

// ---------------------------------------------------------------- Kura ve grup fikstürü

export type Rng = () => number;

export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Takımları rastgele gruplara dağıtır: takım → grup no (1..G). Takım sayısı G × S olmalı. */
export function drawGroups(teamIds: readonly number[], f: CupFormat, rng: Rng = Math.random): Map<number, number> {
  if (teamIds.length !== teamsNeeded(f)) throw new Error(`Kura için ${teamsNeeded(f)} takım gerekir, ${teamIds.length} var`);
  const out = new Map<number, number>();
  shuffle(teamIds, rng).forEach((id, i) => out.set(id, (i % f.groupCount) + 1));
  return out;
}

export interface GroupFixture {
  readonly groupNo: number;
  readonly matchday: number;
  /** Devre (rövanşlı grupta ikinci tur 2); hükmen/erteleme hakları devre başına */
  readonly half: 1 | 2;
  readonly home: number;
  readonly away: number;
}

/** Her grup için lig usulü fikstür (tek maç: ilk devre; rövanşlı: iki devre). Maç günleri tüm gruplarda ortaktır. */
export function groupFixtures(groups: ReadonlyMap<number, readonly number[]>, legs: 1 | 2): GroupFixture[] {
  const out: GroupFixture[] = [];
  for (const [groupNo, ids] of [...groups].sort((a, b) => a[0] - b[0])) {
    for (const m of generateDoubleRoundRobin(ids)) {
      if (legs === 1 && m.half === 2) continue;
      out.push({ groupNo, matchday: m.round, half: m.half, home: m.home, away: m.away });
    }
  }
  return out;
}

export function matchdayCount(groupSize: number, legs: 1 | 2): number {
  const perHalf = groupSize % 2 === 0 ? groupSize - 1 : groupSize;
  return perHalf * legs;
}

// ---------------------------------------------------------------- Grup sıralaması ve elemeye çıkanlar

export interface GroupStanding {
  readonly groupNo: number;
  readonly rows: readonly StandingRow[];
}

export function groupStandings(
  groups: ReadonlyMap<number, readonly number[]>,
  matches: ReadonlyArray<MatchResult & { readonly groupNo: number }>,
  names: ReadonlyMap<number, string>,
): GroupStanding[] {
  return [...groups]
    .sort((a, b) => a[0] - b[0])
    .map(([groupNo, ids]) => ({ groupNo, rows: computeStandings(ids, matches.filter((m) => m.groupNo === groupNo), names) }));
}

export interface Qualifier {
  readonly teamId: number;
  readonly groupNo: number;
  /** Gruptaki sırası (1 = birinci) */
  readonly place: number;
}

/** Gruplar arası karşılaştırma (en iyi üçüncüler, kura torbası): puan → averaj → atılan gol → galibiyet → ad. */
function crossCompare(names: ReadonlyMap<number, string>) {
  return (x: StandingRow, y: StandingRow) =>
    y.points - x.points ||
    y.goalDiff - x.goalDiff ||
    y.goalsFor - x.goalsFor ||
    y.won - x.won ||
    (names.get(x.teamId) ?? "").localeCompare(names.get(y.teamId) ?? "", "tr-TR");
}

/**
 * Elemeye çıkanlar, kura sırasıyla: önce grup birincileri (aralarında en iyiden kötüye), sonra ikinciler …, en sonda
 * en iyi (K+1).'ler. Bu sıranın ilk yarısı kurada "üst torba"dır.
 */
export function qualifiers(standings: readonly GroupStanding[], f: CupFormat, names: ReadonlyMap<number, string>): Qualifier[] {
  const cmp = crossCompare(names);
  const out: Qualifier[] = [];
  for (let place = 1; place <= f.advancePerGroup; place++) {
    const atPlace = standings.flatMap((g) => (g.rows[place - 1] ? [{ row: g.rows[place - 1]!, groupNo: g.groupNo }] : []));
    atPlace.sort((a, b) => cmp(a.row, b.row));
    out.push(...atPlace.map((a) => ({ teamId: a.row.teamId, groupNo: a.groupNo, place })));
  }
  if (f.bestExtra > 0) {
    const place = f.advancePerGroup + 1;
    const atPlace = standings.flatMap((g) => (g.rows[place - 1] ? [{ row: g.rows[place - 1]!, groupNo: g.groupNo }] : []));
    atPlace.sort((a, b) => cmp(a.row, b.row));
    out.push(...atPlace.slice(0, f.bestExtra).map((a) => ({ teamId: a.row.teamId, groupNo: a.groupNo, place })));
  }
  return out;
}

export interface Tie {
  readonly tieNo: number;
  /** 1. maçın ev sahibi (rövanşlıda rövanş diğerinin evinde) */
  readonly first: number;
  readonly second: number;
}

/**
 * İlk eleme kurası: üst torbadaki her takıma alt torbadan rastgele rakip; aynı gruptan eşleşme mümkünse olmaz (geri izleme).
 * Rövanş üst torbadaki takımın evinde (1. maç alt torbadakinin evinde). Final ise tek maç; ev sahibi üst torbadaki.
 */
export function drawKnockout(q: readonly Qualifier[], stage: KnockoutStage, rng: Rng = Math.random): Tie[] {
  const half = q.length / 2;
  const top = shuffle(q.slice(0, half), rng);
  const bottom = q.slice(half);

  const pairs: Array<[Qualifier, Qualifier]> = [];
  const used = new Set<number>();
  const solve = (i: number, strict: boolean): boolean => {
    if (i === top.length) return true;
    for (const b of shuffle(bottom, rng)) {
      if (used.has(b.teamId) || (strict && b.groupNo === top[i]!.groupNo)) continue;
      used.add(b.teamId);
      pairs.push([top[i]!, b]);
      if (solve(i + 1, strict)) return true;
      pairs.pop();
      used.delete(b.teamId);
    }
    return false;
  };
  if (!solve(0, true)) solve(0, false); // tek grup gibi durumlarda kısıt sağlanamaz

  return pairs.map(([t, b], i) => (legsOf(stage) === 1 ? { tieNo: i + 1, first: t.teamId, second: b.teamId } : { tieNo: i + 1, first: b.teamId, second: t.teamId }));
}

/** Sonraki tur ağaçtan: (1, 2) → 1, (3, 4) → 2 … Galipler eşleşme sırasıyla verilir. */
export function nextRoundTies(winnersInOrder: readonly number[]): Tie[] {
  const ties: Tie[] = [];
  for (let i = 0; i + 1 < winnersInOrder.length; i += 2) ties.push({ tieNo: i / 2 + 1, first: winnersInOrder[i]!, second: winnersInOrder[i + 1]! });
  return ties;
}

// ---------------------------------------------------------------- Eşleşme sonucu

export interface LegResult {
  readonly leg: number;
  readonly home: number;
  readonly away: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly decidedWinner: number | null;
}

export interface TieOutcome {
  /** Toplam skor: eşleşmenin ilk takımı (first) için / ikinci için */
  readonly aggFirst: number;
  readonly aggSecond: number;
  readonly complete: boolean;
  /** Eşleşme bitti ve galip belli; toplam eşitse yetkili seçmiş olmalı. */
  readonly winner: number | null;
  /** Bitti ama toplam eşit (bitirici maç bildirilmedi): turu geçeni yetkili seçer */
  readonly needsDecision: boolean;
}

/** Eşleşmenin toplam skoru ve galibi. `first` 1. maçın ev sahibidir. */
export function tieOutcome(first: number, second: number, legs: readonly LegResult[], legCount: 1 | 2): TieOutcome {
  let aggFirst = 0;
  let aggSecond = 0;
  let played = 0;
  let last: LegResult | null = null;
  for (const l of [...legs].sort((a, b) => a.leg - b.leg)) {
    if (l.homeScore === null || l.awayScore === null) continue;
    played += 1;
    last = l;
    aggFirst += l.home === first ? l.homeScore : l.awayScore;
    aggSecond += l.home === first ? l.awayScore : l.homeScore;
  }
  const complete = played >= legCount;
  if (!complete || !last) return { aggFirst, aggSecond, complete: false, winner: null, needsDecision: false };
  if (aggFirst !== aggSecond) return { aggFirst, aggSecond, complete, winner: aggFirst > aggSecond ? first : second, needsDecision: false };
  const picked = last.decidedWinner === first || last.decidedWinner === second ? last.decidedWinner : null;
  return { aggFirst, aggSecond, complete, winner: picked, needsDecision: true };
}

/**
 * Altın gol kuralı: eşleşmeyi bitiren maçın skoru toplamı eşitleyemez. `home` bu maçın ev sahibi; `earlier` önceki ayak (yoksa tek maç);
 * önceki ayağın skoru henüz bilinmiyorsa (null) kontrol edilemez → null. Sorun varsa kullanıcıya gösterilecek metin.
 */
export function goldenGoalProblem(
  home: number,
  homeScore: number,
  awayScore: number,
  earlier: { home: number; homeScore: number | null; awayScore: number | null } | null,
): string | null {
  if (earlier === null) {
    return homeScore === awayScore ? "Kupa elemesinde bu maç berabere bitemez: Mamoball'da altın golle biter. Altın golle biten skoru yaz (örn. 2-1)." : null;
  }
  if (earlier.homeScore === null || earlier.awayScore === null) return null;
  const ownEarlier = earlier.home === home ? earlier.homeScore : earlier.awayScore;
  const theirEarlier = earlier.home === home ? earlier.awayScore : earlier.homeScore;
  const aggHome = ownEarlier + homeScore;
  const aggAway = theirEarlier + awayScore;
  if (aggHome !== aggAway) return null;
  return `Bu skorla eşleşme toplamda **${aggHome}-${aggAway}** berabere kalıyor. Kupa elemesinde toplam eşitken rövanş bitemez: Mamoball'da altın golle biter. Altın golle biten skoru yaz.`;
}

