// Puan durumu hesabı: 3 puan galibiyet, 1 beraberlik. Yalnızca sonucu girilmiş (played / forfeit) maçlar sayılır.
// Bildirilmeyen maç (02:00'de 0-0 kapanan): oynanmış sayılır ama iki takıma da PUAN VERMEZ (kullanıcı kararı 2026-09-20).
// Sıralama (TFF usulü, ikili averaj önce): puan → eşit puanlı takımlar arasındaki maçlarda puan / averaj / atılan gol
//   → genel averaj → atılan gol → en az hükmen kaybı → en az yenilen gol → isim.

export interface MatchResult {
  readonly home: number;
  readonly away: number;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly status: string;
  /** Süre sonunda sonucu bildirilmediği için 0-0 kapanan maç (puansız) */
  readonly unreported?: boolean;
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
  /** Hükmen kaybedilen maç sayısı (sıralama kırılımı) */
  readonly forfeitLosses: number;
  /** Bildirilmediği için puansız kapanan maç sayısı */
  readonly unreported: number;
}

/** Puan tablosu görsel/metinlerinde tek satırlık sıralama dipnotu. */
export const TIEBREAK_NOTE = "Sıralama: puan → ikili averaj → averaj → atılan gol → en az hükmen · bildirilmeyen maç 0-0, puansız";

const COUNTED = new Set(["played", "forfeit"]);

interface Acc {
  p: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  fl: number;
  un: number;
}

function tally(teamIds: readonly number[], matches: readonly MatchResult[]): Map<number, Acc> {
  const rows = new Map<number, Acc>();
  for (const id of teamIds) rows.set(id, { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, fl: 0, un: 0 });
  for (const m of matches) {
    if (!COUNTED.has(m.status) || m.homeScore === null || m.awayScore === null) continue;
    const h = rows.get(m.home);
    const a = rows.get(m.away);
    if (!h || !a) continue;
    h.p += 1;
    a.p += 1;
    if (m.unreported) {
      h.un += 1;
      a.un += 1;
      continue; // 0-0 ama puansız, gol de yazılmaz
    }
    h.gf += m.homeScore;
    h.ga += m.awayScore;
    a.gf += m.awayScore;
    a.ga += m.homeScore;
    if (m.homeScore > m.awayScore) {
      h.w += 1;
      a.l += 1;
      if (m.status === "forfeit") a.fl += 1;
    } else if (m.homeScore < m.awayScore) {
      a.w += 1;
      h.l += 1;
      if (m.status === "forfeit") h.fl += 1;
    } else {
      h.d += 1;
      a.d += 1;
    }
  }
  return rows;
}

const points = (r: Acc) => r.w * 3 + r.d;

export function computeStandings(
  teamIds: readonly number[],
  matches: readonly MatchResult[],
  names: ReadonlyMap<number, string>,
): StandingRow[] {
  const acc = tally(teamIds, matches);
  const table: StandingRow[] = [...acc].map(([teamId, r]) => ({
    teamId,
    played: r.p,
    won: r.w,
    drawn: r.d,
    lost: r.l,
    goalsFor: r.gf,
    goalsAgainst: r.ga,
    goalDiff: r.gf - r.ga,
    points: points(r),
    forfeitLosses: r.fl,
    unreported: r.un,
  }));
  const name = (id: number) => names.get(id) ?? String(id);

  // İkili averaj: eşit puanlı küme içindeki maçlardan mini tablo (tek uygulama, FIFA/TFF usulü).
  const h2h = new Map<number, Acc>();
  const byPoints = new Map<number, number[]>();
  for (const row of table) byPoints.set(row.points, [...(byPoints.get(row.points) ?? []), row.teamId]);
  for (const group of byPoints.values()) {
    if (group.length < 2) continue;
    const inGroup = new Set(group);
    const mini = tally(group, matches.filter((m) => inGroup.has(m.home) && inGroup.has(m.away)));
    for (const [id, r] of mini) h2h.set(id, r);
  }
  const mini = (id: number): Acc => h2h.get(id) ?? { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, fl: 0, un: 0 };

  table.sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    const mx = mini(x.teamId);
    const my = mini(y.teamId);
    return (
      points(my) - points(mx) ||
      my.gf - my.ga - (mx.gf - mx.ga) ||
      my.gf - mx.gf ||
      y.goalDiff - x.goalDiff ||
      y.goalsFor - x.goalsFor ||
      x.forfeitLosses - y.forfeitLosses ||
      x.goalsAgainst - y.goalsAgainst ||
      name(x.teamId).localeCompare(name(y.teamId), "tr-TR")
    );
  });
  return table;
}
