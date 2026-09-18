// Fikstür üretimi: çift devreli lig (herkes herkesle iki kez; ikinci devrede ev/deplasman yer değişir).
// Berger (daire) yöntemi: tek sayıda takımda hayali "bay" eklenir; o hafta bay olan takım maç yapmaz.

export interface FixtureMatch {
  readonly round: number; // hafta (1'den başlar, iki devre boyunca artar)
  readonly half: 1 | 2;
  readonly home: number; // takım (başvuru) ID
  readonly away: number;
}

const BYE = -1;

/** Bir devrede kaç hafta olur (tek sayıda takımda bay dahil). */
export function roundsPerHalf(teamCount: number): number {
  const n = teamCount % 2 === 0 ? teamCount : teamCount + 1;
  return n - 1;
}

export function totalRounds(teamCount: number): number {
  return roundsPerHalf(teamCount) * 2;
}

export function generateDoubleRoundRobin(teamIds: readonly number[]): FixtureMatch[] {
  if (teamIds.length < 2) return [];
  // Berger tablosu: takımlar 1..n numaralanır (n çift; tek ise sonuncu "bay"). n sabit, diğerleri döner.
  // Ev/deplasman dengesi: her takım ilk devrede ⌊(n-1)/2⌋ ya da ⌈(n-1)/2⌉ ev maçı oynar.
  const teams: number[] = teamIds.length % 2 === 0 ? [...teamIds] : [...teamIds, BYE];
  const n = teams.length;
  const m = n - 1;
  const norm = (x: number) => ((((x - 1) % m) + m) % m) + 1; // 1..m
  const firstHalf: FixtureMatch[] = [];

  const push = (round: number, homeNo: number, awayNo: number) => {
    const home = teams[homeNo - 1]!;
    const away = teams[awayNo - 1]!;
    if (home === BYE || away === BYE) return;
    firstHalf.push({ round, half: 1, home, away });
  };

  for (let k = 1; k <= m; k++) {
    // Sabit takım (n) ile k. takım; yön hafta paritesine göre değişir.
    if (k % 2 === 1) push(k, k, n);
    else push(k, n, k);
    // Dönen çiftlerde taraf, i paritesine göre değişir (standart Berger). Aksi halde bir takım devre boyunca
    // hep aynı tarafta kalabiliyordu (16 takımda 15 maç üst üste); şimdi en fazla 3 (devre geçişinde).
    for (let i = 1; i <= n / 2 - 1; i++) {
      if (i % 2 === 1) push(k, norm(k + i), norm(k - i));
      else push(k, norm(k - i), norm(k + i));
    }
  }

  const secondHalf: FixtureMatch[] = firstHalf.map((f) => ({ round: f.round + m, half: 2, home: f.away, away: f.home }));
  return [...firstHalf, ...secondHalf];
}

/** Bu hafta hangi takımlar bay (maçı yok)? */
export function byeTeams(teamIds: readonly number[], roundMatches: readonly { home: number; away: number }[]): number[] {
  const playing = new Set(roundMatches.flatMap((m) => [m.home, m.away]));
  return teamIds.filter((id) => !playing.has(id));
}
