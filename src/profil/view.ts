// Oyuncu ve takım profili kartları — Maçkolik (arsiv.mackolik.com) sayfa düzeni birebir örnek alındı:
//   Oyuncu: başlık (ad, mevki : takım / lig, kayıt, "N KARİYER MAÇI") → "Lig N. Sezon İstatistikleri" → İstatistik (Sezon Bazında,
//   TOPLAM) → Kulüp Kariyeri (Resmi) → Maçları (son maçlar) → Transferler → Kariyer (sezon → takım) → Kupalar/Ödüller.
//   Takım: başlık (ad, lig, kaptanlar, kuruluş, kadro) → Puan Durumu + Form → Maçlar (İçerde/Dışarda, G/B/M) → İstatistik
//   (Maç Sonucu Oranları toplam/içerde/dışarda, gol/maç, CS, hükmen, en farklı) → Kadro (No/Ad/Poz/Maç/Gol/Asist/CS) → Transfer
//   (Gelen/Giden) → Tarihçe (geçmiş sezonlar, tüm zamanlar gol kralları).
// Discord sınırları: embed başına 4096 açıklama, 1024 alan, mesaj başına toplam 6000 karakter (testte kontrol edilir).

import { EmbedBuilder, TimestampStyles, roleMention, time, userMention } from "discord.js";
import { formatValue, valueBreakdown } from "../deger/value.ts";
import { MODES, levelBadge } from "../elo/rating.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { POSITIONS } from "../kayit/positions.ts";
import { formatTime } from "../saat/time.ts";
import type { PlayerEloLine, PlayerProfile, ResultLetter, TeamMatchLine, TeamProfile } from "./data.ts";

const FOOTER = "TYL Lig Botu · Profil";
const FIELD_MAX = 1024;

const RESULT_EMOJI: Record<ResultLetter, string> = { G: "🟩", B: "🟨", M: "🟥" };
const RESULT_LABEL: Record<ResultLetter, string> = { G: "G", B: "B", M: "M" };

function pad(s: string, n: number): string {
  const t = s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s;
  return t.padEnd(n, " ");
}
function num(n: number, w = 3): string {
  return String(n).padStart(w, " ");
}
function code(lines: readonly string[]): string {
  const text = lines.join("\n");
  return `\`\`\`\n${text.length > FIELD_MAX - 8 ? text.slice(0, FIELD_MAX - 9) + "…" : text}\n\`\`\``;
}
function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : time(d, TimestampStyles.ShortDate);
}
function score(m: { homeScore: number | null; awayScore: number | null }): string {
  return m.homeScore === null || m.awayScore === null ? " v " : `${m.homeScore}-${m.awayScore}`;
}
function pct(part: number, total: number): string {
  return total === 0 ? "% 0" : `% ${Math.round((part / total) * 100)}`;
}

/** Rekabet alanı: ortak puan (ilk satır) + oynanmış modların G-M'si; hiç maç yoksa kısa bir bilgi satırı. */
function eloBlock(lines: readonly PlayerEloLine[]): string {
  const [shared, ...modes] = lines;
  if (!shared || shared.matches === 0) return "Henüz ELO ya da Ranked maçı yok. Kuyruğa girerek başlayabilirsin (`/elo`, `/rank`).";
  return [
    `Puan (ELO = Ranked) — **${shared.rating}** ${levelBadge(shared.rating)}${shared.rank ? ` · #${shared.rank}` : ""} · ${shared.wins}G ${shared.losses}M · en yüksek ${shared.best}`,
    ...modes.filter((l) => l.matches > 0).map((l) => `${MODES[l.mode].short}: ${l.wins}G ${l.losses}M`),
  ]
    .join("\n")
    .slice(0, FIELD_MAX);
}

/** Başlıkta tek satır özet: ortak puan (maç yoksa boş). */
function eloHeadline(lines: readonly PlayerEloLine[]): string | null {
  const top = lines[0];
  return top && top.matches > 0 ? `ELO **${top.rating}** ${levelBadge(top.rating)}${top.rank ? ` · #${top.rank}` : ""}` : null;
}

// ---------------------------------------------------------------- Oyuncu profili

/** 1v1 turnuva dereceleri (varsa) Kupalar / Ödüller satırına eklenir. */
function tournamentHonours(h: PlayerProfile["honours"]): string {
  const parts = [
    h.tournamentChampion ? `🏆 Turnuva Şampiyonluğu **${h.tournamentChampion}**` : "",
    h.tournamentRunnerUp ? `🥈 Turnuva İkinciliği **${h.tournamentRunnerUp}**` : "",
    h.tournamentSemi ? `🥉 Turnuva 3.-4. **${h.tournamentSemi}**` : "",
  ].filter(Boolean);
  return parts.length > 0 ? `\n${parts.join(" · ")}` : "";
}

export function buildPlayerProfileEmbeds(p: PlayerProfile, avatarAttachment: string | null): EmbedBuilder[] {
  const pos = p.player.position ? `${POSITIONS[p.player.position].label}` : "Mevki belirtilmemiş";
  const cur = p.current;
  const teamLine = cur?.team ? `**${cur.team.name}**${cur.team.role !== "player" ? ` (${cur.team.role.toUpperCase()} kaptan)` : ""}${cur.leagueName ? ` / ${cur.leagueName}` : ""}` : "Takımsız";
  const header = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setAuthor({ name: "Oyuncu Profili" })
    .setTitle(`${p.player.gameName}${p.player.gameId}`)
    .setDescription(
      [
        `${pos} : ${teamLine}`,
        `Discord : ${userMention(p.player.discordUserId)}${cur?.team?.roleId ? ` · ${roleMention(cur.team.roleId)}` : ""}`,
        `Kayıt : ${when(p.player.decidedAt ?? p.player.createdAt)}`,
        `Piyasa Değeri : **${formatValue(p.values.current)}**${p.values.peak > p.values.current ? ` · en yüksek ${formatValue(p.values.peak)}` : ""}`,
        ...(eloHeadline(p.elo) ? [`Rekabet : ${eloHeadline(p.elo)}`] : []),
        "",
        `# ${p.career.matches}`,
        "-# KARİYER MAÇI",
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  if (avatarAttachment) header.setThumbnail(`attachment://${avatarAttachment}`);
  if (cur) {
    const perMatch = cur.matches > 0 ? (cur.goals / cur.matches).toFixed(1) : "0.0";
    header.addFields(
      { name: `${cur.leagueName ?? "Lig"} ${cur.seasonNumber}. Sezon İstatistikleri`, value: code([`Maç   Gol   Asist   CS    Gol/M`, `${num(cur.matches)}   ${num(cur.goals)}   ${num(cur.assists, 5)}   ${num(cur.cleanSheets, 2)}    ${perMatch.padStart(5)}`, `G-B-M ${cur.won}-${cur.drawn}-${cur.lost}   Maçın Adamı ${cur.potw}   Haftanın Takımı ${cur.totw}`]) },
    );
  }

  // İstatistik — Sezon Bazında (Lig | Takım | Maç | Gol | A | CS) + TOPLAM
  const rows = p.seasons.map((s) => `${pad(`${s.seasonNumber}. Sz`, 7)} ${pad(s.leagueName, 12)} ${pad(s.teamName, 12)} ${num(s.matches)} ${num(s.goals)} ${num(s.assists)} ${num(s.cleanSheets)}`);
  const stats = new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle("İstatistik — Sezon Bazında");
  if (rows.length > 0) {
    stats.addFields(
      { name: "Sezon · Lig · Takım · Maç · Gol · A · CS", value: code([...rows, `${pad("TOPLAM", 33)} ${num(p.career.matches)} ${num(p.career.goals)} ${num(p.career.assists)} ${num(p.career.cleanSheets)}`]) },
      { name: "Kulüp Kariyeri (Resmi)", value: `Maç **${p.career.matches}** · Gol **${p.career.goals}** · Asist **${p.career.assists}** · CS **${p.career.cleanSheets}**`, inline: false },
    );
  } else {
    stats.setDescription("Henüz onaylı lig maçı yok. İlk maç oynandığında sezon tablosu ve kariyer toplamları burada görünür.");
  }
  stats.addFields({ name: "⚡ Rekabet — ELO / Ranked", value: eloBlock(p.elo) });

  // Maçları (son 8): Hafta · Maç · Skor · Sonuç · gol/asist/cs
  const matchRows = p.recentMatches.map((m) => {
    const note = m.forfeit ? " hükmen" : m.unreported ? " bildirilmedi" : "";
    const contrib = [m.goals ? `⚽${m.goals}` : "", m.assists ? `🅰️${m.assists}` : "", m.cleanSheets ? "🧤" : ""].filter(Boolean).join(" ");
    return `${pad(m.stage ? `1v1 ${m.stage.split(" · ")[1] ?? ""}` : `H${m.playRound}`, 6)} ${pad(m.homeName, 11)} ${score(m).padStart(5)} ${pad(m.awayName, 11)} ${m.result ? RESULT_LABEL[m.result] : "-"}${note} ${contrib}`.trimEnd();
  });
  const career = new EmbedBuilder()
    .setColor(UI_COLORS.neutral)
    .setTitle("Maçları · Transferler · Kariyer")
    .addFields(
      { name: "Maçları (son 8)", value: matchRows.length > 0 ? code(matchRows) : "Henüz oynanmış maç yok." },
      {
        name: "Transferler",
        value: p.transfers.length > 0
          ? p.transfers.slice(0, 8).map((t) => `${when(t.at)} · ${transferLabel(t.kind)} · **${t.teamName}**`).join("\n").slice(0, FIELD_MAX)
          : "Transfer/fesih kaydı yok.",
      },
      {
        name: "Kariyer",
        value: p.teams.length > 0 ? p.teams.map((t) => `${t.seasonNumber}. Sezon · **${t.teamName}**${t.role && t.role !== "player" ? ` (${t.role.toUpperCase()})` : ""}${t.current ? "" : " · ayrıldı"}`).join("\n").slice(0, FIELD_MAX) : "Takım geçmişi yok.",
      },
      {
        name: "Kupalar / Ödüller",
        value: `🏆 Şampiyonluk **${p.honours.champion}** · ⚽ Gol Kralı **${p.honours.goals}** · 🅰️ Asist Kralı **${p.honours.assists}** · 🧤 CS Kralı **${p.honours.cleanSheets}**\n⭐ Maçın Adamı **${p.honours.potw}** · 🏅 Haftanın Takımı **${p.honours.totw}**${tournamentHonours(p.honours)}`,
      },
      {
        name: "Piyasa Değeri (sezonluk)",
        value: valueHistory(p).slice(0, FIELD_MAX),
      },
    )
    .setFooter({ text: `${FOOTER} · Maç: kadrodayken takımın oynadığı maçlar · yalnızca onaylı sonuçlar` })
    .setTimestamp();
  return [header, stats, career];
}

/** "15. Sezon 12,50 M €" satırları + güncel sezonun kalem kalem hesabı. */
function valueHistory(p: PlayerProfile): string {
  const seasons = p.values.seasons;
  if (seasons.length === 0) return `${formatValue(p.values.current)} (taban; henüz maç yok)`;
  const lines = seasons.map((s) => `${s.seasonNumber}. Sezon · **${formatValue(s.value)}**`);
  const latest = seasons[0]!;
  const parts = valueBreakdown(latest.input).map((l) => `${l.label} ${l.amount.toFixed(2)}`).join(" + ");
  return [...lines, `-# ${latest.seasonNumber}. Sezon hesabı: ${parts}`].join("\n");
}

function transferLabel(kind: PlayerProfile["transfers"][number]["kind"]): string {
  switch (kind) {
    case "transfer":
      return "📥 Transfer";
    case "forced":
      return "🛠️ Zorunlu transfer";
    case "release_captain":
      return "📤 Fesih (kaptan)";
    case "release_self":
      return "🚪 Fesih (kendi isteği)";
    case "release_forced":
      return "🛠️ Zorunlu fesih";
  }
}

// ---------------------------------------------------------------- Takım profili

function matchRow(t: TeamProfile, m: TeamMatchLine): string {
  const note = m.forfeit ? " (hükmen)" : m.unreported ? " (bildirilmedi)" : m.timeMin !== null ? ` (${formatTime(m.timeMin)})` : "";
  const res = m.result ? RESULT_LABEL[m.result] : m.unreported ? "-" : " ";
  return `${pad(`H${m.playRound}`, 4)} ${pad(m.homeName, 12)} ${score(m).padStart(5)} ${pad(m.awayName, 12)} ${res}${note}`.trimEnd();
}

function ratioBlock(label: string, s: { won: number; drawn: number; lost: number }): string {
  const total = s.won + s.drawn + s.lost;
  return `${pad(label, 8)} G ${pct(s.won, total).padStart(5)} ${num(s.won, 2)} maç · B ${pct(s.drawn, total).padStart(5)} ${num(s.drawn, 2)} maç · M ${pct(s.lost, total).padStart(5)} ${num(s.lost, 2)} maç`;
}

export function buildTeamProfileEmbeds(t: TeamProfile, logoAttachment: string | null): EmbedBuilder[] {
  const st = t.standing;
  const header = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setAuthor({ name: "Takım Profili" })
    .setTitle(t.team.name)
    .setDescription(
      [
        `Lig : **${t.league?.name ?? "—"}**${t.season ? ` · ${t.season.number}. Sezon` : ""}${t.league?.status === "finished" ? " (tamamlandı)" : ""}`,
        `Kaptanlar : ${t.captains.length > 0 ? t.captains.map((c) => `${userMention(c.discordUserId)} (${c.role.toUpperCase()})`).join(" · ") : "—"}`,
        `Kuruluş : ${when(t.team.decidedAt ?? t.team.createdAt)} · Kadro : **${t.roster.length}** oyuncu${t.team.roleId ? ` · ${roleMention(t.team.roleId)}` : ""}`,
        `P.Değeri : **${formatValue(t.squadValue)}**`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  if (logoAttachment) header.setThumbnail(`attachment://${logoAttachment}`);
  header.addFields({
    name: "Puan Durumu",
    value: st
      ? [
          `**${st.rank}.** / ${st.total} · O **${st.row.played}** G **${st.row.won}** B **${st.row.drawn}** M **${st.row.lost}** · A ${st.row.goalsFor}-${st.row.goalsAgainst} (${st.row.goalDiff >= 0 ? "+" : ""}${st.row.goalDiff}) · P **${st.row.points}**`,
          `Form : ${t.form.length > 0 ? t.form.map((r) => `${RESULT_EMOJI[r]} ${r}`).join("  ") : "—"}`,
        ].join("\n")
      : "Bu sezon bir ligde değil.",
  });

  // Maçlar
  const played = t.matches.filter((m) => m.result !== null || m.unreported);
  const upcoming = t.matches.filter((m) => m.result === null && !m.unreported);
  const matches = new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle("Maçlar");
  if (t.matches.length === 0) matches.setDescription("Fikstür yok.");
  else {
    if (played.length > 0) matches.addFields({ name: "Sonuçlar", value: code(played.map((m) => matchRow(t, m))) });
    if (upcoming.length > 0) matches.addFields({ name: "Fikstür", value: code(upcoming.map((m) => matchRow(t, m))) });
  }

  // İstatistik
  const s = t.stats;
  const n = s.total.won + s.total.drawn + s.total.lost;
  const stats = new EmbedBuilder()
    .setColor(UI_COLORS.neutral)
    .setTitle("İstatistik")
    .addFields(
      { name: "Maç Sonucu Oranları", value: code([ratioBlock("Toplam", s.total), ratioBlock("İçerde", s.home), ratioBlock("Dışarda", s.away)]) },
      {
        name: "Genel",
        value: [
          `Maç **${s.played}** · Gol/M **${n > 0 ? (s.goalsFor / n).toFixed(2) : "0.00"}** · Yenilen/M **${n > 0 ? (s.goalsAgainst / n).toFixed(2) : "0.00"}** · CS **${s.cleanSheets}**`,
          `Hükmen kaybı **${s.forfeitLosses}** · Bildirilmeyen **${s.unreported}**`,
          `En farklı galibiyet: ${s.biggestWin ? `**${s.biggestWin.homeName} ${score(s.biggestWin)} ${s.biggestWin.awayName}** (H${s.biggestWin.playRound})` : "—"}`,
          `En farklı mağlubiyet: ${s.biggestLoss ? `**${s.biggestLoss.homeName} ${score(s.biggestLoss)} ${s.biggestLoss.awayName}** (H${s.biggestLoss.playRound})` : "—"}`,
        ].join("\n"),
      },
    );

  // Kadro
  const rosterRows = t.roster.map((r) => `${pad(r.position ? POSITIONS[r.position].short : "—", 3)} ${pad(`${r.player.gameName}${r.player.role !== "player" ? ` (${r.player.role.toUpperCase()})` : ""}`, 18)} ${r.value.toFixed(2).replace(".", ",").padStart(6)} ${num(r.matches)} ${num(r.goals)} ${num(r.assists)} ${num(r.cleanSheets)}`);
  const squad = new EmbedBuilder()
    .setColor(UI_COLORS.neutral)
    .setTitle(t.season ? `Kadro — ${t.season.number}. Sezon` : "Kadro")
    .addFields(
      { name: "Poz · Ad · Değer (M €) · Maç · Gol · Asist · CS", value: code(rosterRows.length > 0 ? rosterRows : ["Kadro boş."]) },
      {
        name: "⚡ ELO",
        value:
          t.squadElo.average === null
            ? "Kadroda ELO/Ranked maçı oynamış oyuncu yok."
            : `Kadro ortalaması **${t.squadElo.average}** (${t.squadElo.rated} oyuncu)${t.squadElo.best ? ` · en yüksek **${t.squadElo.best.name}** ${t.squadElo.best.rating}` : ""}`,
      },
      {
        name: "Transfer",
        value: [
          `**Gelen:** ${t.transfers.in.length > 0 ? t.transfers.in.slice(0, 6).map((x) => `${x.playerName} (${when(x.at)}${x.kind === "forced" ? ", zorunlu" : ""})`).join(", ") : "—"}`,
          `**Giden:** ${t.transfers.out.length > 0 ? t.transfers.out.slice(0, 6).map((x) => `${x.playerName} (${when(x.at)}${x.kind === "forced" ? ", zorunlu" : x.kind === "self" ? ", kendi isteği" : ""})`).join(", ") : "—"}`,
        ].join("\n").slice(0, FIELD_MAX),
      },
      {
        name: "Tarihçe",
        value: [
          t.history.length > 0 ? t.history.map((h) => `${h.seasonNumber}. Sezon · ${h.leagueName} · **${h.rank}.**/${h.total}${h.champion ? " 🏆" : ""}`).join("\n") : "Arşivlenmiş geçmiş sezon yok.",
          t.allTimeScorers.length > 0 ? `**Tüm zamanlar gol kralları:** ${t.allTimeScorers.map((x) => `${x.name} ${x.goals}⚽ ${x.assists}🅰️`).join(" · ")}` : "",
        ].filter(Boolean).join("\n").slice(0, FIELD_MAX),
      },
    )
    .setFooter({ text: `${FOOTER} · Maç: kadrodayken takımın oynadığı maçlar · yalnızca onaylı sonuçlar` })
    .setTimestamp();
  return [header, matches, stats, squad];
}
