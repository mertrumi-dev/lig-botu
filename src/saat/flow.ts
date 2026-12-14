import type { Guild, Message, MessageCreateOptions } from "discord.js";
import { findLeagueById, type League } from "../db/leagues.ts";
import { findMatchById, listMatchesPlayedIn } from "../db/matches.ts";
import {
  clearPostponeRequest,
  listDueScheduling,
  listOpenScheduling,
  listPendingPostponeRequests,
  resolveAuto,
  resolveExpired,
  resolveForfeit,
  resolvePostpone,
  setForfeitResultMessage,
  setSchedulingMessage,
  setStaffTime,
  type Proposal,
} from "../db/scheduling.ts";
import { buildDailyMatchPayload, buildScheduleStartPayload } from "./daily.ts";
import { closeMatchThread, matchChannel } from "./thread.ts";
import { POSTPONE_REQUEST_TTL_MS } from "./time.ts";
import { getGuildSettings } from "../db/settings.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { checkForfeitAlerts } from "../lig/alerts.ts";
import { refreshLiveStandings } from "../lig/live.ts";
import { FORFEIT_SCORE } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { postResultMessage } from "../mac/post.ts";
import { loadMatchView } from "./state.ts";
import { decideSettlement } from "./time.ts";
import {
  proposalPayload,
  resolvedProposalPayload,
  supersededProposalPayload,
  type CardPayload,
} from "./images.ts";
import {
  teamOf,
  type DailyKind,
  type MatchView,
} from "./view.ts";

async function sendTo(guild: Guild, channelId: string | null, what: string, payload: MessageCreateOptions): Promise<{ message: Message | null;
warning: string | null }> {
  if (!channelId) return { message: null, warning: `${what} kanalı ayarlı değil (lig kartı → Kanallar).` };
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !channel.isSendable()) return { message: null, warning: `${what} kanalı bulunamadı ya da bot yazamıyor (<#${channelId}>).` };
    return { message: await channel.send(payload), warning: null };
  } catch (err) {
    log.error("Saat ayarlama mesajı gönderilemedi", { err, channelId, what });
    return { message: null, warning: `${what} kanalına yazılamadı (<#${channelId}>); izinleri kontrol edin.` };
  }
}

export async function postScheduleStart(ctx: AppContext, guild: Guild, league: League, round: number, deadline: Date): Promise<string | null> {
  const settings = getGuildSettings(ctx.db, guild.id);
  const name = (id: number) => findApplicationById(ctx.db, id)?.name ?? `#${id}`;
  const postponed = listMatchesPlayedIn(ctx.db, league.id, round)
    .filter((m) => m.round < round && m.status === "scheduled")
    .map((m) => `${name(m.homeTeamId)} 🆚 ${name(m.awayTeamId)} (${m.round}. hafta)`);
  const r = await sendTo(guild, league.scheduleChannelId, "Saat ayarlama", await buildScheduleStartPayload(ctx, league, round, deadline, postponed));
  return r.warning;
}

export async function sendToMatch(ctx: AppContext, guild: Guild, v: MatchView, payload: MessageCreateOptions): Promise<{ message: Message | null;
warning: string | null }> {
  const target = await matchChannel(ctx, guild, v);
  if (!target) return { message: null, warning: "Ligin saat ayarlama kanalı ayarlı değil ya da bot yazamıyor (lig kartı → Kanallar)." };
  try {
    return { message: (await target.send(payload)) as Message, warning: null };
  } catch (err) {
    log.error("Maç konusuna mesaj gönderilemedi", { err, matchId: v.match.id });
    return { message: null, warning: "Maç konusuna yazılamadı; kanal izinlerini kontrol edin." };
  }
}

export async function sendProposalMessage(ctx: AppContext, guild: Guild, previous: MatchView, v: MatchView, proposal: Proposal, extendedTo: Date | null): Promise<string | null> {
  const prevProposal = previous.proposals.at(-1);
  if (prevProposal) await editProposalMessage(guild, previous, await supersededProposalPayload(ctx, previous, prevProposal));
  const r = await sendToMatch(ctx, guild, v, await proposalPayload(ctx, v, proposal, extendedTo));
  if (r.message) setSchedulingMessage(ctx.db, v.match.id, r.message.channelId, r.message.id);
  return r.warning;
}

async function editProposalMessage(guild: Guild, v: MatchView, payload: CardPayload): Promise<void> {
  const { messageChannelId, messageId } = v.scheduling;
  if (!messageChannelId || !messageId) return;
  try {
    const channel = await guild.channels.fetch(messageChannelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(messageId);
    await message.edit(payload);
  } catch (err) {
    log.warn("Teklif mesajı güncellenemedi", { err, matchId: v.match.id, messageId });
  }
}

export async function closeProposalMessage(ctx: AppContext, guild: Guild, v: MatchView): Promise<void> {
  if (!v.scheduling.messageId) return;
  await editProposalMessage(guild, v, await resolvedProposalPayload(ctx, v));
}

export async function finishMatchThread(ctx: AppContext, guild: Guild, matchId: number): Promise<void> {
  const v = loadMatchView(ctx, matchId);
  if (!v) return;
  const archive = v.scheduling.status === "forfeit" || v.scheduling.status === "postponed" || v.scheduling.status === "expired";
  await closeMatchThread(ctx, guild, v, archive);
}

export async function postDailyMatch(ctx: AppContext, guild: Guild, v: MatchView, info: DailyKind): Promise<string | null> {
  const league = findLeagueById(ctx.db, v.match.leagueId);
  const r = await sendTo(guild, league?.dailyMatchesChannelId ?? null, "Günün maçları", await buildDailyMatchPayload(ctx, v, info));
  return r.warning;
}

export async function postForfeitResult(ctx: AppContext, guild: Guild, matchId: number): Promise<string | null> {
  const m = findMatchById(ctx.db, matchId);
  if (!m || m.homeScore === null || m.awayScore === null) return "Hükmen skoru bulunamadı; sonuç yayınlanmadı.";
  const league = findLeagueById(ctx.db, m.leagueId);
  const r = await postResultMessage(ctx, guild, league?.resultsChannelId ?? null, { leagueId: m.leagueId, round: m.round, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, stats: [], note: "Hükmen" });
  if (r.messageId) setForfeitResultMessage(ctx.db, matchId, r.messageId);
  return r.warning;
}

export async function deleteForfeitResult(ctx: AppContext, guild: Guild, leagueId: number, messageId: string | null): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!messageId || !league?.resultsChannelId) return;
  try {
    const channel = await guild.channels.fetch(league.resultsChannelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(messageId);
    await message.delete();
  } catch (err) {
    log.warn("Hükmen sonuç mesajı silinemedi", { err, messageId });
  }
}

export async function applyUnilateralPostpone(ctx: AppContext, guild: Guild, matchId: number, teamId: number, by: string, reason: string): Promise<boolean> {
  clearPostponeRequest(ctx.db, matchId);
  if (!resolvePostpone(ctx.db, matchId, teamId, by)) return false;
  const v = loadMatchView(ctx, matchId);
  if (!v) return true;
  log.info("Maç ertelendi (tek taraflı)", { matchId, teamId, by, reason, playRound: v.match.playRound });
  const w = await postDailyMatch(ctx, guild, v, { kind: "postponed", byTeamName: teamOf(v, teamId).name });
  if (w) log.warn("Günün maçları yazılamadı", { matchId, warning: w });
  await closeProposalMessage(ctx, guild, v);
  await finishMatchThread(ctx, guild, matchId);
  return true;
}

export async function expirePostponeRequests(ctx: AppContext, now: Date): Promise<void> {
  for (const s of listPendingPostponeRequests(ctx.db)) {
    if (!s.postponeRequestedAt || s.postponeRequestedBy === null) continue;
    const due = new Date(s.postponeRequestedAt).getTime() + POSTPONE_REQUEST_TTL_MS <= now.getTime() || new Date(s.deadlineAt).getTime() <= now.getTime();
    if (!due) continue;
    const league = findLeagueById(ctx.db, s.leagueId);
    const guild = league ? await guildOf(ctx, league.guildId) : null;
    if (!guild) continue;
    await applyUnilateralPostpone(ctx, guild, s.matchId, s.postponeRequestedBy, s.postponeRequestedUser ?? "?", "talep cevapsız kaldı");
  }
}

export async function applyAuto(ctx: AppContext, guild: Guild, matchId: number, timeMin: number): Promise<void> {
  if (!resolveAuto(ctx.db, matchId, timeMin)) return;
  const v = loadMatchView(ctx, matchId);
  if (!v) return;
  log.info("Maç saati otomatik belirlendi (ortası)", { matchId, timeMin });
  const w = await postDailyMatch(ctx, guild, v, { kind: "time", timeMin, auto: true });
  if (w) log.warn("Günün maçları yazılamadı", { matchId, warning: w });
  await closeProposalMessage(ctx, guild, v);
  await finishMatchThread(ctx, guild, matchId);
}

export async function applyStaffTime(ctx: AppContext, guild: Guild, matchId: number, timeMin: number, by: string): Promise<{ ok: boolean;
warning: string | null }> {
  if (!setStaffTime(ctx.db, matchId, timeMin, by)) return { ok: false, warning: null };
  const v = loadMatchView(ctx, matchId);
  if (!v) return { ok: true, warning: null };
  log.info("Maç saati yetkili tarafından atandı", { matchId, timeMin, by });
  const w = await postDailyMatch(ctx, guild, v, { kind: "time", timeMin, auto: false, staff: true });
  if (w) log.warn("Günün maçları yazılamadı", { matchId, warning: w });
  await closeProposalMessage(ctx, guild, v);
  await closeMatchThread(ctx, guild, v, false);
  return { ok: true, warning: w };
}

async function settleOne(ctx: AppContext, guild: Guild, matchId: number, reason: string): Promise<void> {
  const v = loadMatchView(ctx, matchId);
  if (!v || v.scheduling.status !== "open") return;
  if (v.match.status !== "scheduled") {

    resolveExpired(ctx.db, matchId);
    return;
  }
  if (v.scheduling.postponeRequestedBy !== null) {

    await applyUnilateralPostpone(ctx, guild, matchId, v.scheduling.postponeRequestedBy, v.scheduling.postponeRequestedUser ?? "?", reason);
    return;
  }
  const decision = decideSettlement(v.proposals, v.match.homeTeamId, v.match.awayTeamId);
  if (decision.kind === "expired") {
    resolveExpired(ctx.db, matchId);
    log.info("Saat ayarlama süresi doldu: teklif yok", { matchId, reason });
    await finishMatchThread(ctx, guild, matchId);
    return;
  }
  if (decision.kind === "auto") {
    log.info("Saat ayarlama süresi doldu: iki teklif, ortası", { matchId, reason });
    await applyAuto(ctx, guild, matchId, decision.timeMin);
    return;
  }
  if (!resolveForfeit(ctx.db, matchId, decision.loserTeamId, null, FORFEIT_SCORE)) return;
  log.info("Saat ayarlama süresi doldu: cevapsız taraf hükmen kaybetti", { matchId, loserTeamId: decision.loserTeamId, reason });
  const w = await postForfeitResult(ctx, guild, matchId);
  if (w) log.warn("Hükmen sonucu yayınlanamadı", { matchId, warning: w });
  const fresh = loadMatchView(ctx, matchId);
  if (fresh) await closeProposalMessage(ctx, guild, fresh);
  await finishMatchThread(ctx, guild, matchId);
  await afterForfeit(ctx, guild, matchId, decision.loserTeamId);
}

export async function afterForfeit(ctx: AppContext, guild: Guild, matchId: number, loserTeamId: number): Promise<void> {
  const m = findMatchById(ctx.db, matchId);
  if (m) await refreshLiveStandings(ctx, guild, m.leagueId);
  await checkForfeitAlerts(ctx, guild, matchId, [loserTeamId]);
}

async function guildOf(ctx: AppContext, guildId: string): Promise<Guild | null> {
  return ctx.client.guilds.cache.get(guildId) ?? (await ctx.client.guilds.fetch(guildId).catch(() => null));
}

export async function settleDueScheduling(ctx: AppContext, now: Date): Promise<void> {
  await expirePostponeRequests(ctx, now);
  for (const s of listDueScheduling(ctx.db, now)) {
    const league = findLeagueById(ctx.db, s.leagueId);
    const guild = league ? await guildOf(ctx, league.guildId) : null;
    if (!guild) {
      log.warn("Saat ayarlama süresi doldu ama sunucu bulunamadı", { matchId: s.matchId, leagueId: s.leagueId });
      continue;
    }
    await settleOne(ctx, guild, s.matchId, "süre doldu");
  }
}

export async function settleOpenForRound(ctx: AppContext, guild: Guild, leagueId: number, playRound: number): Promise<void> {
  for (const s of listOpenScheduling(ctx.db, leagueId, playRound)) await settleOne(ctx, guild, s.matchId, "hafta kapandı");
}

