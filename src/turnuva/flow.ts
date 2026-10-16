// 1v1 turnuva akışının Discord'a dokunan kısmı (kullanıcı isteği 2026-10-09):
//   başvuru kanalı: görsel panel + Başvur / Başvurumu Geri Çek (başvuru sayısı her başvuruda güncellenir; kapanınca butonlar kalkar)
//   fikstür kanalı: her turun fikstür görseli (sonuç geldikçe aynı mesajlar düzenlenir) + canlı eleme ağacı + şampiyon görseli
//   maç kanalı: her maça alt başlık, iki oyuncu etiketli; saati yazışarak ayarlarlar, sonucu buradan bildirirler.
// Veritabanı kararı her zaman önce yazılır (src/db/turnuva.ts); gönderim hataları uyarı olarak döner / loga yazılır.

import { AttachmentBuilder, ChannelType, ThreadAutoArchiveDuration, userMention, type Guild, type MessageCreateOptions, type MessageEditOptions } from "discord.js";
import { findById } from "../db/players.ts";
import { getSeasonById } from "../db/seasons.ts";
import {
  entryCount,
  findTournament,
  isBye,
  listTMatches,
  roundMessages,
  setApplyMessage,
  setBracketMessage,
  setMatchThread,
  setRoundMessages,
  type CorrectionResult,
  type DecideResult,
  type ResetLeftovers,
  type TMatch,
  type Tournament,
} from "../db/turnuva.ts";
import type { AppContext } from "../discord/types.ts";
import { renderCupChampionImage } from "../gorsel/kupa.ts";
import { renderTournamentBracket, renderTournamentFixture, type BracketMatch, type TourneyMatchView } from "../gorsel/turnuva.ts";
import { renderRankedPanelImage } from "../gorsel/rekabet.ts";
import { upper } from "../gorsel/tyl.ts";
import { log } from "../logger.ts";
import { roundLabel } from "./bracket.ts";
import { APPLY_RULES, MATCH_FORMAT, buildApplyButtons, buildApplyEmbed, buildMatchButtons, buildMatchEmbed, buildReportCard, matchContent, scoreText, threadName, type MatchNames } from "./view.ts";

type Payload = MessageCreateOptions & MessageEditOptions;

/** Eleme ağacı bu kadar turdan büyükse (64'ten fazla oyuncu) çizilmez: görsel okunmayacak kadar uzar. */
export const BRACKET_MAX_ROUNDS = 6;
/** Maç sonucu ve kapanış satırı alt başlıkta kalır; konu kesinleşince arşivlenir (silinmez: maç kaydı). */
const THREAD_ARCHIVE = ThreadAutoArchiveDuration.OneWeek;

const png = (buf: Buffer, name: string) => new AttachmentBuilder(buf, { name });

async function textChannel(guild: Guild, channelId: string | null) {
  if (!channelId) return null;
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  return ch && ch.isTextBased() && ch.isSendable() ? ch : null;
}

/** Oyuncunun görünen adı (oyun içi isim) ve Discord hesabı. */
export function playerInfo(ctx: AppContext, playerId: number | null): { name: string; userId: string | null } {
  if (playerId === null) return { name: "BAY", userId: null };
  const p = findById(ctx.db, playerId);
  return { name: p?.gameName ?? `#${playerId}`, userId: p?.discordUserId ?? null };
}

export function matchNames(ctx: AppContext, m: TMatch): MatchNames {
  const a = playerInfo(ctx, m.p1);
  const b = playerInfo(ctx, m.p2);
  return { p1: a.name, p2: b.name, p1UserId: a.userId ?? "0", p2UserId: b.userId ?? "0" };
}

const seasonNo = (ctx: AppContext, t: Tournament) => (t.seasonId === null ? null : (getSeasonById(ctx.db, t.seasonId)?.number ?? null));
export const roundText = (t: Tournament, round: number) => roundLabel(round, t.totalRounds);

// ---------------------------------------------------------------- Başvuru paneli

async function applyPayload(ctx: AppContext, t: Tournament): Promise<Payload> {
  const n = entryCount(ctx.db, t.id);
  const components = t.status === "open" ? [buildApplyButtons(t)] : [];
  const chip = t.status === "open" ? `${n} BAŞVURU` : t.status === "closed" ? "BAŞVURULAR KAPANDI" : t.status === "running" ? "ELEME SÜRÜYOR" : "BİTTİ";
  try {
    const buf = await renderRankedPanelImage({
      title: upper(t.name),
      chip,
      footerLeft: "1v1 Turnuva",
      modes: [{ title: t.status === "open" ? "BAŞVUR" : "BAŞVURULAR KAPALI", sub: `${n} oyuncu · tek eleme · 2×3 dk`, scrim: false }],
      rules: APPLY_RULES,
    });
    return { content: "", embeds: [], files: [png(buf, "turnuva-basvuru.png")], attachments: [], components };
  } catch (err) {
    log.error("Turnuva başvuru paneli görseli çizilemedi; yazılı karta düşülüyor", { err, tournamentId: t.id });
    return { content: "", embeds: [buildApplyEmbed(t, n)], files: [], attachments: [], components };
  }
}

/** Başvuru panelini düzenler; yoksa (ya da `repost`) yenisini atıp sabitler. Uyarı metni döner (null → tamam). */
export async function refreshApplyPanel(ctx: AppContext, guild: Guild, tournamentId: number, repost = false): Promise<string | null> {
  const t = findTournament(ctx.db, tournamentId);
  if (!t) return "Turnuva bulunamadı.";
  const ch = await textChannel(guild, t.applyChannelId);
  if (!ch) return `Başvuru kanalı bulunamadı ya da bot yazamıyor${t.applyChannelId ? ` (<#${t.applyChannelId}>)` : ""}.`;
  const payload = await applyPayload(ctx, t);
  if (t.applyMessageId) {
    const old = await ch.messages.fetch(t.applyMessageId).catch(() => null);
    if (old && !repost && (await old.edit(payload).then(() => true).catch(() => false))) return null;
    if (old && repost) await old.delete().catch(() => null);
  }
  if (!repost && t.applyMessageId === null && t.status !== "open") return null; // panel hiç atılmamış; kapalıyken atmaya gerek yok
  try {
    const sent = await ch.send(payload);
    setApplyMessage(ctx.db, t.id, sent.id);
    await sent.pin().catch(() => null);
    return null;
  } catch (err) {
    log.error("Turnuva başvuru paneli atılamadı", { err, tournamentId: t.id });
    return `Başvuru paneli atılamadı (<#${t.applyChannelId}>).`;
  }
}

// ---------------------------------------------------------------- Fikstür ve ağaç

/** Maçın görseldeki hâli: kesin skor, galip, bay / hükmen / onay bekliyor notu. */
function matchView(ctx: AppContext, m: TMatch): TourneyMatchView {
  const n = matchNames(ctx, m);
  const done = m.status === "done";
  const scored = done && !m.forfeit && !isBye(m);
  return {
    p1: n.p1,
    p2: isBye(m) ? null : n.p2,
    s1: scored ? m.p1Score : null,
    s2: scored ? m.p2Score : null,
    winner: done ? (m.winner === m.p1 ? 1 : 2) : null,
    bye: isBye(m),
    note: isBye(m) ? "bay geçti" : m.forfeit ? "hükmen" : m.status === "reported" ? "onay bekliyor" : "",
  };
}

/** Turun tek fikstür görseli (bütün maçlar ızgarada); çizilemezse yazılı liste. */
async function roundPayload(ctx: AppContext, t: Tournament, round: number): Promise<Payload> {
  const matches = listTMatches(ctx.db, t.id, round);
  const label = roundText(t, round);
  try {
    const buf = await renderTournamentFixture({ title: t.name, seasonNumber: seasonNo(ctx, t), chip: `${label} · ${matches.filter((m) => !isBye(m)).length} MAÇ`, note: "1v1 Turnuva · 2×3 dk", matches: matches.map((m) => ({ ...matchView(ctx, m), no: m.slot })) });
    return { content: "", embeds: [], files: [png(buf, `turnuva-${t.id}-tur${round}.png`)], attachments: [] };
  } catch (err) {
    log.error("Turnuva fikstür görseli çizilemedi; yazılı listeye düşülüyor", { err, tournamentId: t.id, round });
    const lines = matches.map((m) => {
      const n = matchNames(ctx, m);
      return `${m.slot}. ${n.p1} ${scoreText(m) ?? "vs"} ${n.p2}${isBye(m) ? " (bay)" : ""}`;
    });
    return { content: `**${t.name} · ${label}**\n${lines.join("\n")}`.slice(0, 2000), embeds: [], files: [], attachments: [] };
  }
}

/** Turun fikstürünü atar (ilk kez) ya da var olan mesajı düzenler; eski düzenden kalan fazla mesajlar silinir. */
export async function publishRound(ctx: AppContext, guild: Guild, t: Tournament, round: number): Promise<string[]> {
  const ch = await textChannel(guild, t.fixtureChannelId);
  if (!ch) return ["Fikstür kanalı bulunamadı ya da bot yazamıyor."];
  const payload = await roundPayload(ctx, t, round);
  const [first, ...extra] = roundMessages(ctx.db, t.id, round);
  for (const id of extra) await ch.messages.fetch(id).then((m) => m.delete()).catch(() => null);
  const prev = first ? await ch.messages.fetch(first).catch(() => null) : null;
  if (prev && (await prev.edit(payload).then(() => true).catch(() => false))) {
    setRoundMessages(ctx.db, t.id, round, [prev.id]);
    return [];
  }
  try {
    setRoundMessages(ctx.db, t.id, round, [(await ch.send(payload)).id]);
    return [];
  } catch (err) {
    log.error("Turnuva fikstürü atılamadı", { err, tournamentId: t.id, round });
    return ["Fikstür kanala atılamadı."];
  }
}

/**
 * Ağacın turları: oynanmış / açık turlar gerçek maçlardan (kaynak = oyuncunun geldiği önceki tur maçı), gelecek turlar
 * sırayla ikişer eşleşen yer tutucular (tek kalan sona; galip belliyse adı yazılır).
 */
export function bracketRounds(ctx: AppContext, t: Tournament): Array<{ label: string; matches: BracketMatch[] }> {
  const all = listTMatches(ctx.db, t.id);
  const rounds: Array<{ label: string; matches: BracketMatch[] }> = [];
  const winners: Array<Array<number | null>> = [];
  for (let r = 1; r <= t.totalRounds; r++) {
    const real = all.filter((m) => m.round === r);
    if (real.length > 0) {
      const prev = r > 1 ? all.filter((m) => m.round === r - 1) : [];
      rounds.push({
        label: roundText(t, r),
        matches: real.map((m) => ({
          ...matchView(ctx, m),
          sources: [m.p1, m.p2].map((p) => prev.findIndex((x) => x.status === "done" && x.winner === p)).filter((i) => i >= 0),
        })),
      });
      winners.push(real.map((m) => (m.status === "done" ? m.winner : null)));
      continue;
    }
    const prevW = winners[winners.length - 1] ?? [];
    const matches: BracketMatch[] = [];
    const next: Array<number | null> = [];
    for (let i = 0; i < prevW.length; i += 2) {
      const a = prevW[i] ?? null;
      const single = i + 1 >= prevW.length;
      const b = single ? null : (prevW[i + 1] ?? null);
      matches.push({ p1: a === null ? null : playerInfo(ctx, a).name, p2: b === null ? null : playerInfo(ctx, b).name, s1: null, s2: null, winner: null, bye: false, note: "", sources: single ? [i] : [i, i + 1] });
      next.push(null);
    }
    rounds.push({ label: roundText(t, r), matches });
    winners.push(next);
  }
  return rounds;
}

/** Fikstür kanalındaki tek canlı eleme ağacı mesajı (yoksa atılır). 64'ten büyük turnuvada çizilmez. */
export async function refreshBracket(ctx: AppContext, guild: Guild, tournamentId: number): Promise<void> {
  const t = findTournament(ctx.db, tournamentId);
  if (!t || t.totalRounds === 0 || t.totalRounds > BRACKET_MAX_ROUNDS) return;
  const ch = await textChannel(guild, t.fixtureChannelId);
  if (!ch) return;
  let payload: Payload;
  try {
    const buf = await renderTournamentBracket({
      title: t.name,
      seasonNumber: seasonNo(ctx, t),
      chip: t.status === "finished" ? "TAMAMLANDI" : "ELEME AĞACI",
      rounds: bracketRounds(ctx, t),
      note: "1v1 Turnuva · 2×3 dk",
      champion: t.championPlayerId === null ? null : playerInfo(ctx, t.championPlayerId).name,
    });
    payload = { content: "", embeds: [], files: [png(buf, `turnuva-${t.id}-agac.png`)], attachments: [] };
  } catch (err) {
    log.error("Turnuva eleme ağacı çizilemedi", { err, tournamentId: t.id });
    return;
  }
  if (t.bracketMessageId) {
    const old = await ch.messages.fetch(t.bracketMessageId).catch(() => null);
    if (old && (await old.edit(payload).then(() => true).catch(() => false))) return;
  }
  const sent = await ch.send(payload).catch((err: unknown) => {
    log.error("Turnuva eleme ağacı atılamadı", { err, tournamentId: t.id });
    return null;
  });
  if (sent) setBracketMessage(ctx.db, t.id, sent.id);
}

// ---------------------------------------------------------------- Maç konuları

/** Maçın tek satırlık görseli (konu açılışı ve sonuç). */
async function matchImage(ctx: AppContext, t: Tournament, m: TMatch): Promise<AttachmentBuilder | null> {
  try {
    const buf = await renderTournamentFixture({ title: t.name, seasonNumber: seasonNo(ctx, t), chip: roundText(t, m.round), note: MATCH_FORMAT, matches: [{ ...matchView(ctx, m), no: m.slot }] });
    return png(buf, `turnuva-mac-${m.id}.png`);
  } catch (err) {
    log.error("Turnuva maç görseli çizilemedi", { err, matchId: m.id });
    return null;
  }
}

/** Turun açık (bay olmayan) maçlarına alt başlık açar; zaten açılmış olanı atlar. */
export async function openRoundThreads(ctx: AppContext, guild: Guild, t: Tournament, round: number): Promise<string[]> {
  const ch = t.matchChannelId ? await guild.channels.fetch(t.matchChannelId).catch(() => null) : null;
  if (!ch || ch.type !== ChannelType.GuildText) return ["Maç kanalı bulunamadı ya da metin kanalı değil; alt başlıklar açılamadı."];
  let failed = 0;
  for (const m of listTMatches(ctx.db, t.id, round)) {
    if (isBye(m) || m.threadId || m.status === "done") continue;
    const n = matchNames(ctx, m);
    const label = roundText(t, round);
    try {
      const thread = await ch.threads.create({ name: threadName(label, n.p1, n.p2), autoArchiveDuration: THREAD_ARCHIVE, reason: `1v1 turnuva maçı #${m.id}` });
      setMatchThread(ctx.db, m.id, thread.id);
      const img = await matchImage(ctx, t, m);
      await thread.send({
        content: matchContent(n, label),
        ...(img ? { files: [img] } : { embeds: [buildMatchEmbed(t, label, n)] }),
        components: [buildMatchButtons(m)],
        allowedMentions: { users: [n.p1UserId, n.p2UserId] },
      });
    } catch (err) {
      failed += 1;
      log.warn("Turnuva maç konusu açılamadı (kanal izinleri: Konu Oluştur / Konularda Mesaj Gönder)", { err, matchId: m.id });
    }
  }
  return failed > 0 ? [`${failed} maçın alt başlığı açılamadı (izin). Kartı yenileyip **Fikstürü Yenile** ile tekrar denenebilir.`] : [];
}

async function matchThread(guild: Guild, m: TMatch) {
  if (!m.threadId) return null;
  const th = await guild.channels.fetch(m.threadId).catch(() => null);
  if (!th?.isThread()) return null;
  if (th.archived) await th.setArchived(false).catch(() => null);
  return th;
}

/** Bildirilen skoru konuya onay kartı olarak düşer; rakip etiketlenir. */
export async function postReport(ctx: AppContext, guild: Guild, m: TMatch): Promise<void> {
  const th = await matchThread(guild, m);
  if (!th) return;
  const n = matchNames(ctx, m);
  const reporter = playerInfo(ctx, m.reportedBy);
  const opponent = m.reportedBy === m.p1 ? n.p2UserId : n.p1UserId;
  await th.send({ content: `${userMention(opponent)} skoru onayla ya da yanlışsa doğrusunu bildir.`, ...buildReportCard(m, n, reporter.name), allowedMentions: { users: [opponent] } }).catch((err: unknown) => log.warn("Turnuva onay kartı atılamadı", { err, matchId: m.id }));
}

/**
 * Kesinleşen sonucun ardından: konuya sonuç görseli + kapanış, konu arşivlenir; tur fikstürü düzenlenir;
 * tur bittiyse sıradaki turun fikstürü ve konuları açılır; final bittiyse şampiyon duyurulur. Uyarılar döner.
 */
export async function afterDecision(ctx: AppContext, guild: Guild, r: DecideResult): Promise<string[]> {
  const t = findTournament(ctx.db, r.match.tournamentId)!;
  const m = r.match;
  const warnings: string[] = [];
  const th = await matchThread(guild, m);
  if (th) {
    const winner = playerInfo(ctx, m.winner);
    const img = await matchImage(ctx, t, m);
    const line = m.forfeit ? `⚖️ **${winner.name}** hükmen kazandı.` : `✅ Sonuç kesinleşti: **${winner.name}** tur atladı.`;
    await th.send({ content: line, ...(img ? { files: [img] } : {}), allowedMentions: { users: [] } }).catch(() => null);
    await th.setArchived(true).catch(() => null);
  }
  warnings.push(...(await publishRound(ctx, guild, t, m.round)));
  if (r.newRound !== null) {
    warnings.push(...(await publishRound(ctx, guild, t, r.newRound)));
    warnings.push(...(await openRoundThreads(ctx, guild, t, r.newRound)));
    log.info("1v1 turnuva: yeni tur açıldı", { tournamentId: t.id, round: r.newRound });
  }
  if (r.finished) {
    warnings.push(...(await postChampion(ctx, guild, t.id)));
    await refreshApplyPanel(ctx, guild, t.id);
    log.info("1v1 turnuva bitti", { tournamentId: t.id, champion: t.championPlayerId });
  }
  await refreshBracket(ctx, guild, t.id);
  return warnings;
}

/** Şampiyon görseli fikstür kanalına: büyük ad, final skoru, finale giden yol. */
async function postChampion(ctx: AppContext, guild: Guild, tournamentId: number): Promise<string[]> {
  const t = findTournament(ctx.db, tournamentId)!;
  const ch = await textChannel(guild, t.fixtureChannelId);
  if (!ch || t.championPlayerId === null) return ["Şampiyon fikstür kanalına yazılamadı."];
  const champ = playerInfo(ctx, t.championPlayerId);
  const mine = listTMatches(ctx.db, t.id).filter((m) => m.p1 === t.championPlayerId || m.p2 === t.championPlayerId);
  const final = mine.find((m) => m.round === t.totalRounds)!;
  const fn = matchNames(ctx, final);
  const finalScore = scoreText(final);
  const finalLine = final.forfeit ? `Final · ${fn.p1} - ${fn.p2} · hükmen` : `Final · ${fn.p1} ${finalScore ?? ""} ${fn.p2}`;
  const path = mine.map((m) => {
    const opp = playerInfo(ctx, m.p1 === t.championPlayerId ? m.p2 : m.p1).name;
    if (isBye(m)) return `${roundText(t, m.round)} · bay geçti`;
    if (m.forfeit) return `${roundText(t, m.round)} · ${opp} · hükmen`;
    const own = m.p1 === t.championPlayerId ? m.p1Score : m.p2Score;
    const their = m.p1 === t.championPlayerId ? m.p2Score : m.p1Score;
    return `${roundText(t, m.round)} · ${opp} · ${own}-${their}`;
  });
  const content = `🏆 ${champ.userId ? userMention(champ.userId) : champ.name} **${t.name}** şampiyonu!`;
  try {
    const buf = await renderCupChampionImage({ cupName: t.name, seasonNumber: seasonNo(ctx, t), team: { name: champ.name, logoPath: null }, finalLine, path, roster: [] });
    await ch.send({ content, files: [png(buf, `turnuva-${t.id}-sampiyon.png`)], allowedMentions: { users: champ.userId ? [champ.userId] : [] } });
  } catch (err) {
    log.error("Turnuva şampiyon görseli atılamadı; yazıya düşülüyor", { err, tournamentId: t.id });
    const ok = await ch.send({ content: `${content}\n${finalLine}`, allowedMentions: { users: champ.userId ? [champ.userId] : [] } }).then(() => true).catch(() => false);
    if (!ok) return ["Şampiyon fikstür kanalına yazılamadı."];
  }
  return [];
}

/** Kura çekildi: 1. tur fikstürü, eleme ağacı, alt başlıklar; başvuru paneli "eleme sürüyor" olur. */
export async function announceStart(ctx: AppContext, guild: Guild, tournamentId: number): Promise<string[]> {
  const t = findTournament(ctx.db, tournamentId)!;
  const warnings = [...(await publishRound(ctx, guild, t, 1))];
  await refreshBracket(ctx, guild, t.id);
  warnings.push(...(await openRoundThreads(ctx, guild, t, 1)));
  const w = await refreshApplyPanel(ctx, guild, t.id);
  if (w) warnings.push(w);
  return warnings;
}

/** Sıfırlanan kuranın Discord'daki izlerini siler: maç alt başlıkları, 1. tur fikstür mesajları, eleme ağacı. Uyarılar döner. */
export async function cleanupReset(guild: Guild, t: Tournament, left: ResetLeftovers): Promise<string[]> {
  let failed = 0;
  for (const id of left.threadIds) {
    const th = await guild.channels.fetch(id).catch(() => null);
    if (th && !(await th.delete("1v1 turnuva kurası sıfırlandı").then(() => true).catch(() => false))) failed += 1;
  }
  const ch = await textChannel(guild, t.fixtureChannelId);
  for (const id of [...left.fixtureMessageIds, ...(left.bracketMessageId ? [left.bracketMessageId] : [])]) {
    const m = ch ? await ch.messages.fetch(id).catch(() => null) : null;
    if (m && !(await m.delete().then(() => true).catch(() => false))) failed += 1;
  }
  if (failed > 0) log.warn("Turnuva kura sıfırlama: bazı mesaj/konular silinemedi", { tournamentId: t.id, failed });
  return failed > 0 ? [`${failed} eski fikstür mesajı / maç konusu silinemedi (izin); elle silinebilir.`] : [];
}

/** Yetkili sonuç düzeltmesinden sonra (2026-10-16): maç konusuna not, galip değiştiyse sonraki maçın konusu yeni oyuncuyla yeniden açılır, fikstür ve ağaç yenilenir. */
export async function afterCorrection(ctx: AppContext, guild: Guild, r: CorrectionResult): Promise<string[]> {
  const t = findTournament(ctx.db, r.match.tournamentId)!;
  const m = r.match;
  const warnings: string[] = [];
  const winner = playerInfo(ctx, m.winner);
  const th = await matchThread(guild, m);
  if (th) {
    const img = await matchImage(ctx, t, m);
    const line = `🛠️ Yetkili sonucu düzeltti: **${winner.name}** ${m.forfeit ? "hükmen " : ""}tur atladı.`;
    await th.send({ content: line, ...(img ? { files: [img] } : {}), allowedMentions: { users: [] } }).catch(() => null);
    await th.setArchived(true).catch(() => null);
  }
  if (r.oldNextThreadId) {
    const old = await guild.channels.fetch(r.oldNextThreadId).catch(() => null);
    if (old && !(await old.delete("1v1 turnuva: önceki tur sonucu düzeltildi").then(() => true).catch(() => false))) warnings.push("Sonraki maçın eski alt başlığı silinemedi (izin); elle silinebilir.");
  }
  warnings.push(...(await publishRound(ctx, guild, t, m.round)));
  if (r.next) {
    warnings.push(...(await publishRound(ctx, guild, t, r.next.round)));
    warnings.push(...(await openRoundThreads(ctx, guild, t, r.next.round)));
  }
  await refreshBracket(ctx, guild, t.id);
  log.info("1v1 turnuva sonucu düzeltildi", { tournamentId: t.id, matchId: m.id, winner: m.winner, nextMatchId: r.next?.id ?? null });
  return warnings;
}
