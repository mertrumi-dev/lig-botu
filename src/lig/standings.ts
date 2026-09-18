// Puan durumu hesabı: 3 puan galibiyet, 1 beraberlik. Sıralama: puan → averaj → atılan gol → isim.
// Yalnızca sonucu girilmiş (played / forfeit) maçlar sayılır.

export interface MatchResult {
  readonly home: number;
  readonly away: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly status: string;
}

export interface StandingRow {
  readonly teamId: number;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly goalDiff: number;
  readonly points: number;
}

const COUNTED = new Set(["played", "forfeit"]);

export function computeStandings(
  teamIds: readonly number[],
  matches: readonly MatchResult[],
  names: ReadonlyMap<number, string>,
): StandingRow[] {
  const rows = new Map<number, { p: number; w: number; d: number; l: number; gf: number; ga: number }>();
  for (const id of teamIds) rows.set(id, { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 });

  for (const m of matches) {
    if (!COUNTED.has(m.status) || m.homeScore === null || m.awayScore === null) continue;
    const h = rows.get(m.home);
    const a = rows.get(m.away);
    if (!h || !a) continue;
    h.p += 1;
    a.p += 1;
    h.gf += m.homeScore;
    h.ga += m.awayScore;
    a.gf += m.awayScore;
    a.ga += m.homeScore;
    if (m.homeScore > m.awayScore) {
      h.w += 1;
      a.l += 1;
    } else if (m.homeScore < m.awayScore) {
      a.w += 1;
      h.l += 1;
    } else {
      h.d += 1;
      a.d += 1;
    }
  }

  const table: StandingRow[] = [...rows].map(([teamId, r]) => ({
    teamId,
    played: r.p,
    won: r.w,
    drawn: r.d,
    lost: r.l,
    goalsFor: r.gf,
    goalsAgainst: r.ga,
    goalDiff: r.gf - r.ga,
    points: r.w * 3 + r.d,
  }));
  const name = (id: number) => names.get(id) ?? String(id);
  table.sort(
    (x, y) =>
      y.points - x.points ||
      y.goalDiff - x.goalDiff ||
      y.goalsFor - x.goalsFor ||
      name(x.teamId).localeCompare(name(y.teamId), "tr-TR"),
  );
  return table;
}
