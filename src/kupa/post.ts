// Kupa kanalı paylaşımları. Kural (kullanıcı 2026-09-26/27): bot kanala yazı atmaz, yalnızca görsel; görselin üstüne özet yazılmaz
// (fikstürde yalnızca o gün oynayan takımların rol etiketi ve Maç Sonucu Bildir butonu).
// Her kupanın kendi kanalları vardır (kupa kartı → Kanallar; lig satırının kanalları):
//   Fikstür kanalı: her gün (02:00) o günün maçları — grup maç günü ya da eleme maçı — + sonuç bildirme butonu.
//   Tablo kanalı: canlı grup tablosu ve canlı eleme ağacı (tek mesaj, her sonuçta düzenlenir, sabitlenir).
//   Duyuru kanalı (yoksa tablo kanalı): şampiyon görseli.
//   Maç sonuçları, saat ayarlama, günün maçları, sonuç onayı ligdeki akışla kendi kanallarına düşer.
// Gönderim hatası işlemi durdurmaz; uyarı metni döner, dosya loguna yazılır.

import { AttachmentBuilder, roleMention, type Guild, type Message } from "discord.js";
import { cupLeague, findCupById, listCupMatches, setLiveBracketMessageId, setLiveGroupsMessageId, type Cup, type CupMatch } from "../db/cups.ts";
import type { League } from "../db/leagues.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import { findById as findPlayerById } from "../db/players.ts";
import type { AppContext } from "../discord/types.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage, renderCupGroupsImage, type BracketTie, type FixtureRowInput, type KupaTeam } from "../gorsel/kupa.ts";
import { log } from "../logger.ts";
import { reportButtonRow } from "../mac/view.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { CUPS, STAGE_LABEL, groupLetter, legsOf, nextStage, type KnockoutStage } from "./format.ts";
import { cupGroupStandings, firstStageOf, knockoutRounds, totalMatchdays, type TieView } from "./state.ts";

export const cupName = (cup: Pick<Cup, "kind">) => CUPS[cup.kind].name;
const short = (cup: Pick<Cup, "kind">) => CUPS[cup.kind].short;

function seasonNo(ctx: AppContext, cup: Cup): number {
  return getSeasonById(ctx.db, cup.seasonId)?.number ?? 0;
}

export function kupaTeam(ctx: AppContext, id: number): KupaTeam {
  const app = findApplicationById(ctx.db, id);
  return { name: app?.name ?? `#${id}`, logoPath: app ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null };
}

type ChannelKind = "fixture" | "standings" | "announce";
const CHANNEL_LABEL: Record<ChannelKind, string> = { fixture: "fikstür kanalı", standings: "tablo kanalı", announce: "duyuru kanalı" };

function channelIdOf(league: League, kind: ChannelKind): string | null {
  if (kind === "fixture") return league.fixtureChannelId || null;
  if (kind === "standings") return league.standingsChannelId || null;
  return league.announceChannelId || league.standingsChannelId || null;
}

interface SendOptions {
  readonly editId?: string | null;
  readonly content?: string;
  readonly withReportButton?: boolean;
}

/** Görseli kupanın kanalına gönderir; `editId` verilmişse o mesajı düzenler (bulunamazsa yenisini atar). Gönderilen mesaj ya da uyarı. */
async function sendImage(ctx: AppContext, guild: Guild, cup: Cup, kind: ChannelKind, png: Buffer, fileName: string, what: string, opts: SendOptions = {}): Promise<{ message: Message | null; warning: string | null }> {
  const channelId = channelIdOf(cupLeague(ctx.db, cup), kind);
  if (!channelId) return { message: null, warning: `Kupanın ${CHANNEL_LABEL[kind]} ayarlı değil (kupa kartı → Kanallar); ${what} gönderilmedi.` };
  try {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { message: null, warning: `${what} gönderilemedi: kanal bulunamadı ya da bot yazamıyor (<#${channelId}>).` };
    const file = new AttachmentBuilder(png, { name: fileName });
    const components = opts.withReportButton ? [reportButtonRow()] : [];
    if (opts.editId) {
      const existing = await channel.messages.fetch(opts.editId).catch(() => null);
      if (existing) return { message: await existing.edit({ content: opts.content ?? "", files: [file], attachments: [], components }), warning: null };
      log.warn("Kupa mesajı bulunamadı; yeniden gönderiliyor", { cupId: cup.id, what, editId: opts.editId });
    }
    return { message: await channel.send({ ...(opts.content ? { content: opts.content } : {}), files: [file], components }), warning: null };
  } catch (err) {
    log.error("Kupa kanalına gönderim başarısız", { err, cupId: cup.id, what });
    return { message: null, warning: `${what} gönderilemedi (<#${channelId}>); kanal izinlerini kontrol edin.` };
  }
}

// ---------------------------------------------------------------- Gruplar

export async function groupsImage(ctx: AppContext, cup: Cup): Promise<Buffer> {
  const f = cup.format!;
  const standings = cupGroupStandings(ctx.db, cup);
  const total = totalMatchdays(cup);
  const day = cupLeague(ctx.db, cup).lastPostedRound;
  const chip = cup.status === "group" ? (day > 0 ? `GRUP AŞAMASI · ${Math.min(day, total)}. MAÇ GÜNÜ` : "GRUP AŞAMASI · KURA") : "GRUP AŞAMASI · TAMAMLANDI";
  return renderCupGroupsImage({
    cupName: cupName(cup),
    seasonNumber: seasonNo(ctx, cup),
    chip: `${short(cup)} · ${chip}`,
    groups: standings.map((g) => ({
      letter: groupLetter(g.groupNo),
      rows: g.rows.map((r) => ({ team: kupaTeam(ctx, r.teamId), played: r.played, won: r.won, drawn: r.drawn, lost: r.lost, goalDiff: r.goalDiff, points: r.points })),
    })),
    advance: f.advancePerGroup,
    bestExtra: f.bestExtra,
    note: `${total} maç günü · ${f.groupLegs === 2 ? "rövanşlı" : "tek maç"}`,
  });
}

/** Canlı grup tablosunu günceller (yoksa gönderip sabitler). */
export async function refreshLiveGroups(ctx: AppContext, guild: Guild, cupId: number): Promise<string | null> {
  const cup = findCupById(ctx.db, cupId);
  if (!cup || !cup.format || cup.status === "setup") return null;
  try {
    const { message, warning } = await sendImage(ctx, guild, cup, "standings", await groupsImage(ctx, cup), `${cup.kind}-gruplar.png`, "Grup tablosu", { editId: cup.liveGroupsMessageId });
    if (message && message.id !== cup.liveGroupsMessageId) {
      setLiveGroupsMessageId(ctx.db, cup.id, message.id);
      await message.pin().catch((err: unknown) => log.warn("Kupa grup tablosu sabitlenemedi (Mesajları Yönet izni?)", { err, cupId }));
    }
    return warning;
  } catch (err) {
    log.error("Kupa grup tablosu çizilemedi", { err, cupId });
    return "Grup tablosu görseli çizilemedi.";
  }
}

// ---------------------------------------------------------------- Fikstür

function scoreOf(m: CupMatch): string | null {
  return m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} - ${m.awayScore}` : null;
}

const legLabel = (stage: KnockoutStage, leg: number) => (legsOf(stage) === 1 ? "TEK MAÇ" : leg === 1 ? "1. MAÇ" : "RÖVANŞ");

/** Günün fikstür görseli: grup maç günü (grup harfiyle) ya da eleme günü (eşleşme no + ayak). */
async function roundImage(ctx: AppContext, cup: Cup, round: number, matches: readonly CupMatch[]): Promise<Buffer> {
  const first = matches[0]!;
  if (first.stage === "group") {
    const rows: FixtureRowInput[] = [...matches]
      .sort((a, b) => (a.groupNo ?? 0) - (b.groupNo ?? 0))
      .map((m) => ({ tag: groupLetter(m.groupNo ?? 1), tagSmall: "GRUP", home: kupaTeam(ctx, m.homeTeamId), away: kupaTeam(ctx, m.awayTeamId), score: scoreOf(m) }));
    return renderCupFixtureImage({
      cupName: cupName(cup),
      seasonNumber: seasonNo(ctx, cup),
      title: cupName(cup),
      chip: `${short(cup)} · ${round}. MAÇ GÜNÜ`,
      rows,
      note: `Grup aşaması · ${round} / ${totalMatchdays(cup)}. maç günü`,
    });
  }
  const stage = first.stage;
  const rows: FixtureRowInput[] = [...matches]
    .sort((a, b) => (a.tieNo ?? 0) - (b.tieNo ?? 0))
    .map((m) => ({ tag: String(m.tieNo ?? ""), tagSmall: legLabel(stage, m.leg), home: kupaTeam(ctx, m.homeTeamId), away: kupaTeam(ctx, m.awayTeamId), score: scoreOf(m) }));
  return renderCupFixtureImage({
    cupName: cupName(cup),
    seasonNumber: seasonNo(ctx, cup),
    title: cupName(cup),
    chip: `${short(cup)} · ${STAGE_LABEL[stage]}${legsOf(stage) === 2 ? ` · ${legLabel(stage, first.leg)}` : ""}`,
    rows,
    note: legsOf(stage) === 2 ? `${STAGE_LABEL[stage]} · rövanşlı, toplam skor; eşitse penaltı` : `${STAGE_LABEL[stage]} · tek maç; berabereyse penaltı`,
  });
}

/**
 * Günlük paylaşım (02:00): o günün kupa maçları fikstür kanalına görsel + o gün oynayan takımların rol etiketi + sonuç bildirme butonu.
 * Gün maçı yoksa null; gönderim hatasında uyarı.
 */
export async function postCupRound(ctx: AppContext, guild: Guild, league: League, round: number): Promise<string | null> {
  const cup = league.cupId !== null ? findCupById(ctx.db, league.cupId) : null;
  if (!cup) return null;
  const matches = listCupMatches(ctx.db, cup.id).filter((m) => m.round === round);
  if (matches.length === 0) return null;
  try {
    const roles = matches
      .flatMap((m) => [m.homeTeamId, m.awayTeamId])
      .map((id) => findApplicationById(ctx.db, id)?.roleId)
      .filter((r): r is string => Boolean(r));
    const png = await roundImage(ctx, cup, round, matches);
    return (await sendImage(ctx, guild, cup, "fixture", png, `${cup.kind}-gun-${round}.png`, "Kupa fikstürü", { content: roles.map(roleMention).join(" "), withReportButton: true })).warning;
  } catch (err) {
    log.error("Kupa fikstür görseli çizilemedi", { err, cupId: cup.id, round });
    return "Kupa fikstürü çizilemedi.";
  }
}

// ---------------------------------------------------------------- Eleme ağacı

function tieDetail(t: TieView): string {
  const legs = t.legs.filter((l) => l.homeScore !== null).map((l) => `${l.homeScore}-${l.awayScore}`);
  const last = t.legs.at(-1);
  const pen = last && last.penHome !== null && last.penAway !== null ? `PEN ${last.penHome}-${last.penAway}` : null;
  return [...legs, ...(pen ? [pen] : [])].join(" · ");
}

/** Ağacın tüm sütunları: açılmış turlar gerçek eşleşmeler, açılmamışlar önceki turun galipleri (belli değilse "?"). */
export function bracketRounds(ctx: AppContext, cup: Cup): Array<{ label: string; ties: BracketTie[] }> {
  const first = firstStageOf(cup);
  if (!first) return [];
  const opened = new Map(knockoutRounds(ctx.db, cup).map((r) => [r.stage, r.ties]));
  const out: Array<{ label: string; ties: BracketTie[] }> = [];
  let prevWinners: Array<number | null> | null = null;
  for (let stage: KnockoutStage | null = first; stage; stage = nextStage(stage)) {
    const ties = opened.get(stage);
    if (ties) {
      out.push({
        label: STAGE_LABEL[stage],
        ties: ties.map((t) => {
          const played = t.legs.some((l) => l.homeScore !== null);
          return {
            first: kupaTeam(ctx, t.first),
            second: kupaTeam(ctx, t.second),
            aggFirst: played ? t.outcome.aggFirst : null,
            aggSecond: played ? t.outcome.aggSecond : null,
            detail: tieDetail(t),
            winner: t.outcome.winner === null ? null : t.outcome.winner === t.first ? "first" : "second",
          };
        }),
      });
      prevWinners = ties.map((t) => t.outcome.winner);
    } else {
      const count: number = prevWinners ? Math.floor(prevWinners.length / 2) : 0;
      const ties: BracketTie[] = [];
      for (let i = 0; i < count; i++) {
        const a = prevWinners![i * 2] ?? null;
        const b = prevWinners![i * 2 + 1] ?? null;
        ties.push({ first: a === null ? null : kupaTeam(ctx, a), second: b === null ? null : kupaTeam(ctx, b), aggFirst: null, aggSecond: null, detail: "", winner: null });
      }
      out.push({ label: STAGE_LABEL[stage], ties });
      prevWinners = ties.map(() => null);
    }
  }
  return out;
}

export async function refreshLiveBracket(ctx: AppContext, guild: Guild, cupId: number): Promise<string | null> {
  const cup = findCupById(ctx.db, cupId);
  if (!cup || (cup.status !== "knockout" && cup.status !== "finished")) return null;
  try {
    const rounds = bracketRounds(ctx, cup);
    const png = await renderBracketImage({
      cupName: cupName(cup),
      seasonNumber: seasonNo(ctx, cup),
      chip: `${short(cup)} · ELEME TURLARI`,
      rounds,
      note: "Eleme rövanşlı, toplam skor · final tek maç",
    });
    const { message, warning } = await sendImage(ctx, guild, cup, "standings", png, `${cup.kind}-eleme-agaci.png`, "Eleme ağacı", { editId: cup.liveBracketMessageId });
    if (message && message.id !== cup.liveBracketMessageId) {
      setLiveBracketMessageId(ctx.db, cup.id, message.id);
      await message.pin().catch((err: unknown) => log.warn("Kupa eleme ağacı sabitlenemedi (Mesajları Yönet izni?)", { err, cupId }));
    }
    return warning;
  } catch (err) {
    log.error("Kupa eleme ağacı çizilemedi", { err, cupId });
    return "Eleme ağacı görseli çizilemedi.";
  }
}

/** Canlı grup tablosu ve (eleme başladıysa) ağaç; her sonuç onayı / geri alma / hükmen sonrası (lig/live.ts buraya yönlendirir). */
export async function refreshCupLive(ctx: AppContext, guild: Guild, cupId: number): Promise<string[]> {
  return [await refreshLiveGroups(ctx, guild, cupId), await refreshLiveBracket(ctx, guild, cupId)].filter((w): w is string => w !== null);
}

// ---------------------------------------------------------------- Şampiyon

export async function postChampion(ctx: AppContext, guild: Guild, cup: Cup, championId: number): Promise<string | null> {
  try {
    const rounds = knockoutRounds(ctx.db, cup);
    const path: string[] = [];
    let finalLine = "";
    for (const r of rounds) {
      const t = r.ties.find((x) => x.first === championId || x.second === championId);
      if (!t) continue;
      const opp = t.first === championId ? t.second : t.first;
      const own = t.first === championId ? t.outcome.aggFirst : t.outcome.aggSecond;
      const their = t.first === championId ? t.outcome.aggSecond : t.outcome.aggFirst;
      const last = t.legs.at(-1);
      const pen = last && last.penHome !== null && last.penAway !== null ? ` (pen. ${last.homeTeamId === championId ? last.penHome : last.penAway}-${last.homeTeamId === championId ? last.penAway : last.penHome})` : "";
      const line = `${STAGE_LABEL[r.stage]} · ${kupaTeam(ctx, opp).name} · ${legsOf(r.stage) === 2 ? "toplam " : ""}${own}-${their}${pen}`;
      path.push(line);
      if (r.stage === "final") finalLine = `Final: ${kupaTeam(ctx, championId).name} ${own} - ${their} ${kupaTeam(ctx, opp).name}${pen}`;
    }
    const roster = getRoster(ctx.db, championId).map((e) => {
      const p = findPlayerById(ctx.db, e.playerId);
      return { name: e.gameName, avatarPath: p?.avatarPath ? uploadAbsolutePath(ctx.config.dataDir, p.avatarPath) : null, captain: e.role !== "player" };
    });
    const png = await renderCupChampionImage({ cupName: cupName(cup), seasonNumber: seasonNo(ctx, cup), team: kupaTeam(ctx, championId), finalLine, path, roster });
    const role = findApplicationById(ctx.db, championId)?.roleId;
    return (await sendImage(ctx, guild, cup, "announce", png, `${cup.kind}-sampiyon.png`, "Şampiyon görseli", role ? { content: roleMention(role) } : {})).warning;
  } catch (err) {
    log.error("Kupa şampiyon görseli çizilemedi", { err, cupId: cup.id });
    return "Şampiyon görseli çizilemedi.";
  }
}
