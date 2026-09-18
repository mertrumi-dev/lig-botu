import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Match } from "../src/db/matches.ts";
import { renderStandingsImage, renderWeekImage, type ImageTeam } from "../src/lig/image.ts";
import { computeStandings } from "../src/lig/standings.ts";
import { byeTeams, generateDoubleRoundRobin, totalRounds } from "../src/lig/fixture.ts";
const out = process.argv[2]!; mkdirSync(out, { recursive: true });
function fakeLogo(name: string, color: string): string {
  const c = createCanvas(256, 256); const x = c.getContext("2d");
  x.fillStyle = color; x.beginPath(); x.arc(128, 128, 120, 0, Math.PI * 2); x.fill();
  x.fillStyle = "rgba(255,255,255,0.9)"; x.beginPath(); x.moveTo(128, 40); x.lineTo(210, 96); x.lineTo(186, 200); x.lineTo(70, 200); x.lineTo(46, 96); x.closePath(); x.fill();
  x.fillStyle = color; x.font = "bold 96px Quicksand"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(name[0]!, 128, 136);
  const p = join(out, `logo-${name}.png`); writeFileSync(p, c.toBuffer("image/png")); return p;
}
const names = ["Kartal Esports", "Anadolu Aslanları", "Boğaziçi Boğaları", "Çukurova Kurtları", "Karadeniz Şahinleri Futbol Kulübü", "Ege Yunusları", "Marmara Kaplanları", "Trakya Yıldızları", "Akdeniz Timsahları", "İç Anadolu Kartalları", "Doğu Ekspres", "Batı Rüzgarı", "Kuzey Yıldızı", "Güney Fırtınası", "Başkent Gücü", "Liman Balıkçıları"];
const colors = ["#e74c3c", "#3498db", "#2ecc71", "#9b59b6", "#e67e22", "#1abc9c", "#f1c40f", "#34495e", "#16a085", "#c0392b", "#2980b9", "#27ae60", "#8e44ad", "#d35400", "#7f8c8d", "#2c3e50"];
const teams = new Map<number, ImageTeam>();
names.forEach((name, i) => teams.set(i + 1, { id: i + 1, name, logoPath: i % 3 !== 1 ? fakeLogo(name, colors[i]!) : null }));
const ids = [...teams.keys()];
const fx = generateDoubleRoundRobin(ids); let mid = 1;
const matches: Match[] = fx.map((m) => { const played = m.round <= 4; return { id: mid++, leagueId: 1, round: m.round, half: m.half, homeTeamId: m.home, awayTeamId: m.away, homeScore: played ? (mid * 7) % 5 : null, awayScore: played ? (mid * 3) % 4 : null, status: played ? "played" : "scheduled" }; });
const rows = computeStandings(ids, matches.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, status: m.status })), new Map([...teams].map(([id, t]) => [id, t.name])));
writeFileSync(join(out, "puan-tablosu.png"), await renderStandingsImage({ leagueName: "TPL", seasonNumber: 15, playedRounds: 4, totalRounds: totalRounds(ids.length), rows, teams }));
const rm = matches.filter((m) => m.round === 5);
writeFileSync(join(out, "fikstur.png"), await renderWeekImage({ leagueName: "TPL", seasonNumber: 15, round: 5, totalRounds: totalRounds(ids.length), matches: rm, byes: byeTeams(ids, rm.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId }))), teams }));
// 3 takımlı test ligi gibi
const ids3 = [1, 2, 3]; const rm3 = generateDoubleRoundRobin(ids3).filter((m) => m.round === 1).map((m, i) => ({ id: i, leagueId: 1, round: 1, half: 1 as const, homeTeamId: m.home, awayTeamId: m.away, homeScore: null, awayScore: null, status: "scheduled" as const }));
writeFileSync(join(out, "fikstur-3takim.png"), await renderWeekImage({ leagueName: "TPL", seasonNumber: 15, round: 1, totalRounds: 6, matches: rm3, byes: byeTeams(ids3, rm3.map((m) => ({ home: m.homeTeamId, away: m.awayTeamId }))), teams }));
console.log("ok");
