// Kupa kanalı paylaşımları. Kural (kullanıcı 2026-09-26/27): bot kanala yazı atmaz, yalnızca görsel; görselin üstüne özet yazılmaz.
//   Canlı gruplar: tek mesaj, her grup sonucunda düzenlenir (kupa başlarken gönderilir ve sabitlenir).
//   Canlı eleme ağacı: tek mesaj, eleme başlarken gönderilir, her eleme sonucunda düzenlenir.
//   Maç günü / tur fikstürü, maç sonucu (düzeltmede aynı mesaj düzenlenir), şampiyon: ayrı mesajlar.
// Gönderim hatası işlemi durdurmaz; uyarı metni döner, dosya loguna yazılır.

import { AttachmentBuilder, type Guild, type Message } from "discord.js";
import { findCupById, setCupMatchResultMessageId, setLiveBracketMessageId, setLiveGroupsMessageId, type Cup, type CupMatch } from "../db/cups.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import { findById as findPlayerById } from "../db/players.ts";
import type { AppContext } from "../discord/types.ts";
import { renderMatchCardImage } from "../gorsel/mackart.ts";
import { renderBracketImage, renderCupChampionImage, renderCupFixtureImage, renderCupGroupsImage, type BracketTie, type FixtureRowInput, type KupaTeam } from "../gorsel/kupa.ts";
import { log } from "../logger.ts";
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

const NO_CHANNEL = "Kupa kanalı ayarlı değil (kupa kartı → Kanal); görsel gönderilmedi.";

async function cupChannel(guild: Guild, cup: Cup) {
  if (!cup.channelId) return null;
  const channel = await guild.channels.fetch(cup.channelId).catch(() => null);
  return channel && channel.isTextBased() && channel.isSendable() ? channel : null;
}

/** Görseli kanala gönderir; `editId` verilmişse o mesajı düzenler (bulunamazsa yenisini atar). Gönderilen mesaj ya da uyarı. */
async function sendImage(guild: Guild, cup: Cup, png: Buffer, fileName: string, what: string, editId: string | null = null): Promise<{ message: Message | null; warning: string | null }> {
  if (!cup.channelId) return { message: null, warning: NO_CHANNEL };
  try {
    const channel = await cupChannel(guild, cup);
    if (!channel) return { message: null, warning: `${what} gönderilemedi: kupa kanalı bulunamadı ya da bot yazamıyor (<#${cup.channelId}>).` };
    const file = new AttachmentBuilder(png, { name: fileName });
    if (editId) {
      const existing = await channel.messages.fetch(editId).catch(() => null);
      if (existing) return { message: await existing.edit({ content: "", files: [file], attachments: [] }), warning: null };
      log.warn("Kupa mesajı bulunamadı; yeniden gönderiliyor", { cupId: cup.id, what, editId });
    }
    return { message: await channel.send({ files: [file] }), warning: null };
  } catch (err) {
    log.error("Kupa kanalına gönderim başarısız", { err, cupId: cup.id, what });
    return { message: null, warning: `${what} gönderilemedi (<#${cup.channelId}>); kanal izinlerini kontrol edin.` };
  }
}

// ---------------------------------------------------------------- Gruplar

export async function groupsImage(ctx: AppContext, cup: Cup): Promise<Buffer> {
  const f = cup.format!;
  const standings = cupGroupStandings(ctx.db, cup);
  const total = totalMatchdays(cup);
  const chip = cup.status === "group" ? `GRUP AŞAMASI · ${cup.currentMatchday}. MAÇ GÜNÜ` : "GRUP AŞAMASI · TAMAMLANDI";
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
    const { message, warning } = await sendImage(guild, cup, await groupsImage(ctx, cup), `${cup.kind}-gruplar.png`, "Grup tablosu", cup.liveGroupsMessageId);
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

function penText(m: CupMatch): string | undefined {
  return m.penHome !== null && m.penAway !== null ? `PEN ${m.penHome}-${m.penAway}` : undefined;
}

/** Grup maç gününün fikstürü (oynananlarda skor). */
export async function postMatchday(ctx: AppContext, guild: Guild, cup: Cup, matchday: number, matches: readonly CupMatch[]): Promise<string | null> {
  try {
    const rows: FixtureRowInput[] = matches
      .filter((m) => m.matchday === matchday)
      .sort((a, b) => (a.groupNo ?? 0) - (b.groupNo ?? 0))
      .map((m) => ({ tag: groupLetter(m.groupNo ?? 1), tagSmall: "GRUP", home: kupaTeam(ctx, m.homeTeamId), away: kupaTeam(ctx, m.awayTeamId), score: scoreOf(m) }));
    const png = await renderCupFixtureImage({
      cupName: cupName(cup),
      seasonNumber: seasonNo(ctx, cup),
      title: cupName(cup),
      chip: `${short(cup)} · ${matchday}. MAÇ GÜNÜ`,
      rows,
      note: `Grup aşaması · ${matchday} / ${totalMatchdays(cup)}. maç günü`,
    });
    return (await sendImage(guild, cup, png, `${cup.kind}-mac-gunu-${matchday}.png`, "Maç günü fikstürü")).warning;
  } catch (err) {
    log.error("Kupa maç günü görseli çizilemedi", { err, cupId: cup.id, matchday });
    return "Maç günü fikstürü çizilemedi.";
  }
}

const legLabel = (stage: KnockoutStage, leg: number) => (legsOf(stage) === 1 ? "TEK MAÇ" : leg === 1 ? "1. MAÇ" : "RÖVANŞ");

/** Eleme turunun fikstürü: her eşleşmenin maçları sırayla. */
export async function postRound(ctx: AppContext, guild: Guild, cup: Cup, stage: KnockoutStage, ties: readonly TieView[]): Promise<string | null> {
  try {
    const rows: FixtureRowInput[] = ties.flatMap((t) =>
      t.legs.map((m) => {
        const pen = penText(m);
        return { tag: String(t.tieNo), tagSmall: legLabel(stage, m.leg), home: kupaTeam(ctx, m.homeTeamId), away: kupaTeam(ctx, m.awayTeamId), score: scoreOf(m), ...(pen ? { sub: pen } : {}) };
      }),
    );
    const png = await renderCupFixtureImage({
      cupName: cupName(cup),
      seasonNumber: seasonNo(ctx, cup),
      title: cupName(cup),
      chip: `${short(cup)} · ${STAGE_LABEL[stage]}`,
      rows,
      note: legsOf(stage) === 2 ? `${STAGE_LABEL[stage]} · rövanşlı, toplam skor` : `${STAGE_LABEL[stage]} · tek maç`,
    });
    return (await sendImage(guild, cup, png, `${cup.kind}-${stage}.png`, `${STAGE_LABEL[stage]} fikstürü`)).warning;
  } catch (err) {
    log.error("Kupa tur görseli çizilemedi", { err, cupId: cup.id, stage });
    return "Tur fikstürü çizilemedi.";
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
    const { message, warning } = await sendImage(guild, cup, png, `${cup.kind}-eleme-agaci.png`, "Eleme ağacı", cup.liveBracketMessageId);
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

// ---------------------------------------------------------------- Maç sonucu

/** Maç sonucu görseli; düzeltmede aynı mesaj düzenlenir. */
export async function postCupResult(ctx: AppContext, guild: Guild, cup: Cup, m: CupMatch, tie: TieView | null): Promise<string | null> {
  if (m.homeScore === null || m.awayScore === null) return null;
  try {
    const stageText = m.stage === "group" ? `${groupLetter(m.groupNo ?? 1)} GRUBU · ${m.matchday}. MAÇ GÜNÜ` : `${STAGE_LABEL[m.stage]} · ${legLabel(m.stage, m.leg)}`;
    let small: string | undefined;
    let highlight: "home" | "away" | null = m.homeScore > m.awayScore ? "home" : m.awayScore > m.homeScore ? "away" : null;
    let caption: string | undefined;
    if (tie && m.stage !== "group") {
      const legs2 = legsOf(m.stage) === 2;
      const aggHome = m.homeTeamId === tie.first ? tie.outcome.aggFirst : tie.outcome.aggSecond;
      const aggAway = m.homeTeamId === tie.first ? tie.outcome.aggSecond : tie.outcome.aggFirst;
      const pen = penText(m);
      if (legs2 && tie.outcome.complete) small = `TOPLAM ${aggHome}-${aggAway}${pen ? ` · ${pen}` : ""}`;
      else if (pen) small = pen;
      if (tie.outcome.winner !== null) {
        highlight = tie.outcome.winner === m.homeTeamId ? "home" : "away";
        const next = nextStage(m.stage);
        caption = `${kupaTeam(ctx, tie.outcome.winner).name} ${next ? `${STAGE_LABEL[next]}'e yükseldi` : "şampiyon"}`.toLocaleUpperCase("tr-TR");
      }
    }
    const png = await renderMatchCardImage({
      title: "MAÇ SONUCU",
      chip: `${short(cup)} · ${stageText}`,
      leagueName: cupName(cup),
      seasonNumber: seasonNo(ctx, cup),
      home: kupaTeam(ctx, m.homeTeamId),
      away: kupaTeam(ctx, m.awayTeamId),
      center: { kicker: "MAÇ SONU", big: `${m.homeScore} - ${m.awayScore}`, ...(small ? { small } : {}), tone: "hot" },
      highlight,
      ...(caption ? { caption } : {}),
    });
    const { message, warning } = await sendImage(guild, cup, png, `${cup.kind}-mac-${m.id}.png`, "Maç sonucu", m.resultMessageId);
    if (message && message.id !== m.resultMessageId) setCupMatchResultMessageId(ctx.db, m.id, message.id);
    return warning;
  } catch (err) {
    log.error("Kupa maç sonucu çizilemedi", { err, cupId: cup.id, matchId: m.id });
    return "Maç sonucu görseli çizilemedi.";
  }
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
    return (await sendImage(guild, cup, png, `${cup.kind}-sampiyon.png`, "Şampiyon görseli")).warning;
  } catch (err) {
    log.error("Kupa şampiyon görseli çizilemedi", { err, cupId: cup.id });
    return "Şampiyon görseli çizilemedi.";
  }
}
