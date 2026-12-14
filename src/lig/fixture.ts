export interface FixtureMatch {
  readonly round: number;
  readonly half: 1 | 2;
  readonly home: number;
  readonly away: number;
}

const BYE = -1;

export function roundsPerHalf(teamCount: number): number {
  const n = teamCount % 2 === 0 ? teamCount : teamCount + 1;
  return n - 1;
}

export function totalRounds(teamCount: number): number {
  return roundsPerHalf(teamCount) * 2;
}

export function generateDoubleRoundRobin(teamIds: readonly number[]): FixtureMatch[] {
  if (teamIds.length < 2) return [];

  const teams: number[] = teamIds.length % 2 === 0 ? [...teamIds] : [...teamIds, BYE];
  const n = teams.length;
  const m = n - 1;
  const norm = (x: number) => ((((x - 1) % m) + m) % m) + 1;
  const firstHalf: FixtureMatch[] = [];

  const push = (round: number, homeNo: number, awayNo: number) => {
    const home = teams[homeNo - 1]!;
    const away = teams[awayNo - 1]!;
    if (home === BYE || away === BYE) return;
    firstHalf.push({ round, half: 1, home, away });
  };

  for (let k = 1; k <= m; k++) {

    if (k % 2 === 1) push(k, k, n);
    else push(k, n, k);

    for (let i = 1; i <= n / 2 - 1; i++) {
      if (i % 2 === 1) push(k, norm(k + i), norm(k - i));
      else push(k, norm(k - i), norm(k + i));
    }
  }

  const secondHalf: FixtureMatch[] = firstHalf.map((f) => ({ round: f.round + m, half: 2, home: f.away, away: f.home }));
  return [...firstHalf, ...secondHalf];
}

export function byeTeams(teamIds: readonly number[], roundMatches: readonly { home: number; away: number }[]): number[] {
  const playing = new Set(roundMatches.flatMap((m) => [m.home, m.away]));
  return teamIds.filter((id) => !playing.has(id));
}

