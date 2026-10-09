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
  type DecideResult,
  type TMatch,
  type Tournament,
} from "../db/turnuva.ts";
import type { AppContext } from "../discord/types.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage, type BracketTie, type FixtureRowInput } from "../gorsel/kupa.ts";
import { renderRankedPanelImage } from "../gorsel/rekabet.ts";
import { upper } from "../gorsel/tyl.ts";
import { log } from "../logger.ts";
import { roundLabel } from "./bracket.ts";
import { APPLY_RULES, MATCH_FORMAT, buildApplyButtons, buildApplyEmbed, buildMatchButtons, buildMatchEmbed, buildReportCard, matchContent, scoreText, threadName, type MatchNames } from "./view.ts";

type Payload = MessageCreateOptions & MessageEditOptions;

/** Bir fikstür görselinde en fazla bu kadar maç; fazlası ikinci görsele. */
export const ROWS_PER_IMAGE = 16;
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

function fixtureRow(ctx: AppContext, m: TMatch): FixtureRowInput {
  const n = matchNames(ctx, m);
  return {
    tag: String(m.slot),
    tagSmall: "MAÇ",
    home: { name: n.p1, logoPath: null },
    away: { name: n.p2, logoPath: null },
    score: scoreText(m),
    ...(isBye(m) ? { sub: "bay geçti" } : m.status === "reported" ? { sub: "onay bekliyor" } : m.forfeit ? { sub: "hükmen" } : {}),
  };
}

async function roundPayloads(ctx: AppContext, t: Tournament, round: number): Promise<Payload[]> {
  const matches = listTMatches(ctx.db, t.id, round);
  const chunks: TMatch[][] = [];
  for (let i = 0; i < matches.length; i += ROWS_PER_IMAGE) chunks.push(matches.slice(i, i + ROWS_PER_IMAGE));
  const label = roundText(t, round);
  const out: Payload[] = [];
  for (const [i, chunk] of chunks.entries()) {
    const part = chunks.length > 1 ? ` · ${i + 1}/${chunks.length}` : "";
    try {
      const buf = await renderCupFixtureImage({ cupName: t.name, seasonNumber: seasonNo(ctx, t), title: t.name, chip: `${label}${part}`, rows: chunk.map((m) => fixtureRow(ctx, m)), note: "1v1 Turnuva · 2×3 dk" });
      out.push({ content: "", embeds: [], files: [png(buf, `turnuva-${t.id}-tur${round}-${i + 1}.png`)], attachments: [] });
    } catch (err) {
      log.error("Turnuva fikstür görseli çizilemedi; yazılı listeye düşülüyor", { err, tournamentId: t.id, round });
      const lines = chunk.map((m) => {
        const n = matchNames(ctx, m);
        return `${m.slot}. ${n.p1} ${scoreText(m) ?? "vs"} ${n.p2}${isBye(m) ? " (bay)" : ""}`;
      });
      out.push({ content: `**${t.name} · ${label}${part}**\n${lines.join("\n")}`, embeds: [], files: [], attachments: [] });
    }
  }
  return out;
}

/** Turun fikstürünü atar (ilk kez) ya da var olan mesajları düzenler. */
export async function publishRound(ctx: AppContext, guild: Guild, t: Tournament, round: number): Promise<string[]> {
  const ch = await textChannel(guild, t.fixtureChannelId);
  if (!ch) return ["Fikstür kanalı bulunamadı ya da bot yazamıyor."];
  const payloads = await roundPayloads(ctx, t, round);
  const old = roundMessages(ctx.db, t.id, round);
  const ids: string[] = [];
  for (const [i, p] of payloads.entries()) {
    const prev = old[i] ? await ch.messages.fetch(old[i]!).catch(() => null) : null;
    if (prev && (await prev.edit(p).then(() => true).catch(() => false))) {
      ids.push(prev.id);
      continue;
    }
    try {
      ids.push((await ch.send(p)).id);
    } catch (err) {
      log.error("Turnuva fikstürü atılamadı", { err, tournamentId: t.id, round });
      return ["Fikstür kanala atılamadı."];
    }
  }
  setRoundMessages(ctx.db, t.id, round, ids);
  return [];
}

function bracketTies(ctx: AppContext, t: Tournament): Array<{ label: string; ties: BracketTie[] }> {
  const all = listTMatches(ctx.db, t.id);
  const rounds: Array<{ label: string; ties: BracketTie[] }> = [];
  for (let r = 1; r <= t.totalRounds; r++) {
    const count = 2 ** (t.totalRounds - r);
    const ties: BracketTie[] = [];
    for (let slot = 1; slot <= count; slot++) {
      const m = all.find((x) => x.round === r && x.slot === slot);
      if (!m) {
        ties.push({ first: null, second: null, aggFirst: null, aggSecond: null, detail: "", winner: null });
        continue;
      }
      const n = matchNames(ctx, m);
      const done = m.status === "done";
      ties.push({
        first: { name: n.p1, logoPath: null },
        second: { name: n.p2, logoPath: null },
        aggFirst: done && !m.forfeit && !isBye(m) ? m.p1Score : null,
        aggSecond: done && !m.forfeit && !isBye(m) ? m.p2Score : null,
        detail: isBye(m) ? "bay" : m.forfeit ? "hükmen" : "",
        winner: done ? (m.winner === m.p1 ? "first" : "second") : null,
      });
    }
    rounds.push({ label: roundText(t, r), ties });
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
    const buf = await renderBracketImage({ cupName: t.name, seasonNumber: seasonNo(ctx, t), chip: t.status === "finished" ? "TAMAMLANDI" : "ELEME AĞACI", rounds: bracketTies(ctx, t), note: "1v1 Turnuva" });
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
    const buf = await renderCupFixtureImage({ cupName: t.name, seasonNumber: seasonNo(ctx, t), title: t.name, chip: roundText(t, m.round), rows: [fixtureRow(ctx, m)], note: MATCH_FORMAT });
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
