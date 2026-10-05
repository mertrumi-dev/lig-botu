// Maç konusundaki saat ayarlama mesajlarının görsel hali (kullanıcı isteği 2026-09-26: "saat ayarlamalar falan normal, yazılı bir
// şey istemiyorum, her şey tasarıma sadık görsel olacak"): açılış, saat teklifi, eski teklif, karara bağlanan teklif, erteleme talebi
// ve cevabı, rakip gelmedi, kapanış. Hepsi gorsel/mackart.ts iskeletiyle çizilir (iki logo, ortada saat / ERTELENDİ / hükmen skoru).
// Mesajda yalnızca etiketler + kısa bir satır kalır; butonlar aynen. Görsel çizilemezse view.ts'teki eski yazılı kart gider.

import { AttachmentBuilder, type ActionRowBuilder, type ButtonBuilder, type EmbedBuilder } from "discord.js";
import type { NoShowClaim } from "../db/noshow.ts";
import type { Proposal } from "../db/scheduling.ts";
import { findLeagueById } from "../db/leagues.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { ui } from "../discord/ui.ts";
import { renderMatchCardImage, type MatchCardInput } from "../gorsel/mackart.ts";
import { FORFEIT_SCORE } from "../lig/validation.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { clockTR } from "./daily.ts";
import { cupRoundLabel } from "../kupa/label.ts";
import { NOSHOW_WAIT_MIN, PROPOSALS_PER_TEAM, decideSettlement, formatTime, kickoffAt } from "./time.ts";
import {
  THREAD_RULE,
  buildNoShowMessage,
  buildPostponeRequestMessage,
  buildProposalMessage,
  buildResolvedProposalMessage,
  buildSupersededProposalMessage,
  buildThreadClosing,
  buildThreadOpening,
  opponentOf,
  teamOf,
  type MatchView,
} from "./view.ts";

/** Gönderilecek / düzenlenecek mesaj. `attachments: []` düzenlemede eski görseli kaldırır (gönderimde yok sayılır). */
export interface CardPayload {
  content: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
  files: AttachmentBuilder[];
  attachments: [];
}

type Body = Omit<MatchCardInput, "chip" | "leagueName" | "seasonNumber" | "home" | "away">;

/** Görseldeki hafta etiketi: "1. LİG · 3. HAFTA" ya da ertelenen maçta "1. LİG · 2. HAFTADAN ERTELENEN". */
function chipOf(ctx: AppContext, v: MatchView): string {
  const cup = v.isPostponed ? null : cupRoundLabel(ctx.db, v.match.leagueId, v.match.playRound);
  if (cup) return `${v.leagueName} · ${cup}`;
  return `${v.leagueName} · ${v.isPostponed ? `${v.match.round}. haftadan ertelenen` : `${v.match.playRound}. hafta`}`;
}

function side(v: MatchView, teamId: number | null): "home" | "away" | null {
  return teamId === null ? null : teamId === v.home.id ? "home" : "away";
}

/** Hükmen skoru ev - deplasman sırasıyla: kaybeden takım 0. */
function forfeitScore(v: MatchView, loserTeamId: number | null): string {
  return loserTeamId === v.home.id ? `0 - ${FORFEIT_SCORE}` : `${FORFEIT_SCORE} - 0`;
}

/** Maçın güncel durumu ortadaki panel için (açılış / kapanış / karara bağlanan teklif). */
export function statusCard(v: MatchView): Body {
  const s = v.scheduling;
  const resolved = s.resolvedTeamId === null ? null : teamOf(v, s.resolvedTeamId).name;
  switch (s.status) {
    case "agreed":
      return { title: "MAÇ SAATİ", center: { kicker: "MAÇ SAATİ", big: formatTime(s.timeMin ?? 0), small: s.staffSet ? "yetkili belirledi" : "iki takım anlaştı", tone: "ok" } };
    case "auto":
      return { title: "MAÇ SAATİ", center: { kicker: "MAÇ SAATİ", big: formatTime(s.timeMin ?? 0), small: "ilk tekliflerin ortası", tone: "ok" }, caption: "Anlaşma olmadı; iki takımın ilk tekliflerinin ortası yazıldı" };
    case "forfeit": {
      const winner = s.resolvedTeamId === null ? null : opponentOf(v, s.resolvedTeamId).id;
      return { title: "HÜKMEN", center: { kicker: "HÜKMEN", big: forfeitScore(v, s.resolvedTeamId), small: "sonuç kanalına yazıldı", tone: "bad" }, highlight: side(v, winner), ...(resolved ? { caption: `${resolved} hükmen kaybetti` } : {}) };
    }
    case "postponed":
      return { title: "MAÇ ERTELENDİ", center: { kicker: "DURUM", big: "ERTELENDİ", small: "sıradaki hafta oynanır", tone: "pending" }, caption: `${resolved ?? "?"} tarafından` };
    case "expired":
      return { title: "SÜRE DOLDU", center: { kicker: "SÜRE DOLDU", big: "—", small: "teklif gelmedi", tone: "off" }, caption: "Saat önerisi yapılmadı" };
    default: {
      if (s.postponeRequestedBy !== null) {
        return { title: "ERTELEME TALEBİ", center: { kicker: "ERTELEME", big: "TALEP", small: "rakip cevabı bekleniyor", tone: "pending" }, highlight: side(v, s.postponeRequestedBy), caption: `${teamOf(v, s.postponeRequestedBy).name} ertelemek istiyor` };
      }
      const last = v.proposals.at(-1);
      if (last) {
        return { title: "SAAT TEKLİFİ", center: { kicker: "BEKLEYEN TEKLİF", big: formatTime(last.timeMin), small: `${opponentOf(v, last.teamId).name} yanıtlamalı`, tone: "pending" }, highlight: side(v, last.teamId), caption: `${teamOf(v, last.teamId).name} teklif etti` };
      }
      return { title: "SAAT AYARLAMA", center: { kicker: "SON SAAT", big: clockTR(new Date(s.deadlineAt)), small: "henüz teklif yok", tone: "hot" } };
    }
  }
}

async function render(ctx: AppContext, v: MatchView, body: Body): Promise<Buffer> {
  const league = findLeagueById(ctx.db, v.match.leagueId);
  const team = (id: number, name: string) => {
    const app = findApplicationById(ctx.db, id);
    return { name, logoPath: app?.logoPath ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null };
  };
  return renderMatchCardImage({
    ...body,
    chip: chipOf(ctx, v),
    leagueName: v.leagueName,
    seasonNumber: league ? (getSeasonById(ctx.db, league.seasonId)?.number ?? null) : null,
    home: team(v.home.id, v.home.name),
    away: team(v.away.id, v.away.name),
  });
}

interface Fallback {
  content?: string;
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<ButtonBuilder>[];
}

/** Görsel + etiketler + kısa satır + aynı butonlar; çizim hata verirse yazılı kart. */
async function toCard(ctx: AppContext, v: MatchView, body: Body, line: string, fallback: Fallback, what: string): Promise<CardPayload> {
  const mentions = fallback.content ?? "";
  try {
    const png = await render(ctx, v, body);
    return {
      content: [mentions, line].filter(Boolean).join("\n"),
      embeds: [],
      components: fallback.components,
      files: [new AttachmentBuilder(png, { name: `saat-${v.match.id}.png` })],
      attachments: [],
    };
  } catch (err) {
    log.error("Saat ayarlama görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: v.match.id, what });
    return { content: mentions, embeds: fallback.embeds, components: fallback.components, files: [], attachments: [] };
  }
}

const vs = (v: MatchView) => `**${v.home.name} - ${v.away.name}**`;

export function threadOpeningPayload(ctx: AppContext, v: MatchView): Promise<CardPayload> {
  const s = v.scheduling;
  const body: Body = {
    ...statusCard(v),
    title: "SAAT AYARLAMA",
    lines: {
      title: "Bu konu",
      items: [
        `Saat teklifi, kabul ve erteleme talebi burada · Rakip gelmedi: saat kanalındaki Saat Ayarla panelinden (maç saatinden ${NOSHOW_WAIT_MIN} dk sonra)`,
        "Butonlar iki takımın kaptanları içindir · anlaşma olmazsa yetkili Saat Ata ile belirler",
        `Son saat ${clockTR(new Date(s.deadlineAt))} · tek taraf teklif verip cevap alamazsa cevapsız taraf hükmen ${FORFEIT_SCORE}-0 kaybeder`,
        THREAD_RULE,
      ],
    },
  };
  return toCard(ctx, v, body, `🕘 ${vs(v)} · saat ayarlama başladı`, buildThreadOpening(v), "açılış");
}

export function threadClosingPayload(ctx: AppContext, v: MatchView): Promise<CardPayload> {
  return toCard(ctx, v, statusCard(v), `📌 ${vs(v)} · maç durumu`, buildThreadClosing(v), "kapanış");
}

export function proposalPayload(ctx: AppContext, v: MatchView, proposal: Proposal, extendedTo: Date | null): Promise<CardPayload> {
  const from = teamOf(v, proposal.teamId);
  const to = opponentOf(v, proposal.teamId);
  // Süre dolunca verilecek karar: rakip de teklif verdiyse ilk tekliflerin ortası, vermediyse hükmen.
  const ifSilent = decideSettlement(v.proposals, v.match.homeTeamId, v.match.awayTeamId);
  const body: Body = {
    title: "SAAT TEKLİFİ",
    center: { kicker: "TEKLİF", big: formatTime(proposal.timeMin), small: "Türkiye saati", tone: "hot" },
    highlight: side(v, proposal.teamId),
    caption: `${from.name} teklif etti`,
    lines: {
      title: "Ne yapılır",
      items: [
        `${to.name} kaptanları: Kabul Et ya da Saat Teklifi Gönder ile yeni saat`,
        `${from.name}, rakip yanıtlayana kadar bu maçta işlem yapamaz`,
        `Teklif hakkı: ${v.home.name} ${v.rights.home.proposalsUsed}/${PROPOSALS_PER_TEAM} · ${v.away.name} ${v.rights.away.proposalsUsed}/${PROPOSALS_PER_TEAM}`,
        `Son saat ${clockTR(new Date(v.scheduling.deadlineAt))}${extendedTo ? " (ilk teklif geç geldi, 30 dk uzadı)" : ""} · ${ifSilent.kind === "auto" ? `cevapsız kalırsa ilk tekliflerin ortası (${formatTime(ifSilent.timeMin)}) yazılır` : `cevapsız kalırsa ${to.name} hükmen kaybeder`}`,
      ],
    },
  };
  return toCard(ctx, v, body, `🕘 ${vs(v)} · **${from.name}** saat olarak **${formatTime(proposal.timeMin)}** teklif etti`, buildProposalMessage(v, proposal, extendedTo), "teklif");
}

/** Yeni teklif gelince eskisi: butonlar kalkar, görsel "eski teklif" olur. */
export function supersededProposalPayload(ctx: AppContext, v: MatchView, proposal: Proposal): Promise<CardPayload> {
  const from = teamOf(v, proposal.teamId);
  const body: Body = { title: "SAAT TEKLİFİ", center: { kicker: "ESKİ TEKLİF", big: formatTime(proposal.timeMin), small: "yeni teklif gönderildi", tone: "off" }, highlight: side(v, proposal.teamId), caption: `${from.name} teklifi · yeni teklif aşağıda` };
  return toCard(ctx, v, body, `🕘 ${vs(v)} · eski teklif (${from.name}: ${formatTime(proposal.timeMin)})`, { ...buildSupersededProposalMessage(v, proposal), content: "" }, "eski teklif");
}

/** Karara bağlanan maçın son teklif mesajı: butonsuz, güncel durum. */
export function resolvedProposalPayload(ctx: AppContext, v: MatchView): Promise<CardPayload> {
  return toCard(ctx, v, statusCard(v), `🕘 ${vs(v)} · karara bağlandı`, { ...buildResolvedProposalMessage(v), content: "" }, "karar");
}

export function postponeRequestPayload(ctx: AppContext, v: MatchView, requesterTeamId: number, until: Date): Promise<CardPayload> {
  const req = teamOf(v, requesterTeamId);
  const opp = opponentOf(v, requesterTeamId);
  const body: Body = {
    title: "ERTELEME TALEBİ",
    center: { kicker: "CEVAP SÜRESİ", big: clockTR(until), small: "Türkiye saati", tone: "pending" },
    highlight: side(v, requesterTeamId),
    caption: `${req.name} maçı sıradaki haftaya ertelemek istiyor`,
    lines: {
      title: "Ne olur",
      items: [
        `${opp.name} kaptanları: Kabul Et → maç hemen ertelenir`,
        "Reddet → maç yine ertelenir, beklemeden",
        `${clockTR(until)} saatine kadar cevap gelmezse maç yine ertelenir`,
        `Erteleme hakkı her durumda ${req.name} takımından düşer`,
      ],
    },
  };
  return toCard(ctx, v, body, `⏸️ ${vs(v)} · **${req.name}** erteleme istiyor`, buildPostponeRequestMessage(v, requesterTeamId, until), "erteleme talebi");
}

/** Erteleme talebine cevap geldi (kabul / red): talep mesajı butonsuz "ERTELENDİ" görseline döner. */
export function postponeAnsweredPayload(ctx: AppContext, v: MatchView, requesterTeamId: number, accepted: boolean): Promise<CardPayload> {
  const req = teamOf(v, requesterTeamId);
  const opp = opponentOf(v, requesterTeamId);
  const body: Body = {
    title: "MAÇ ERTELENDİ",
    center: { kicker: accepted ? "KABUL EDİLDİ" : "REDDEDİLDİ", big: "ERTELENDİ", small: "sıradaki hafta oynanır", tone: "pending" },
    highlight: side(v, requesterTeamId),
    caption: `${req.name} takımının erteleme hakkı düştü`,
    lines: {
      title: "Durum",
      items: [
        accepted ? `${opp.name} talebi kabul etti; maç sıradaki haftaya kaydı` : `${opp.name} talebi reddetti; maç yine ertelendi (tek taraflı)`,
        "Ertelenen maç tekrar ertelenemez",
      ],
    },
  };
  const text = accepted ? `**${req.name}** takımının erteleme hakkı düştü.` : `**${req.name}** maçı tek taraflı erteledi (erteleme hakkı düştü).`;
  const fallback = { content: "", embeds: [accepted ? ui.success("Erteleme kabul edildi", `${vs(v)} sıradaki haftaya kaydı; ${text}`) : ui.warning("Erteleme talebi reddedildi", `${text} Maç sıradaki haftaya kaydı.`)], components: [] };
  return toCard(ctx, v, body, `⏸️ ${vs(v)} · ertelendi · ${text}`, fallback, "erteleme cevabı");
}

export function noShowPayload(ctx: AppContext, v: MatchView, claim: NoShowClaim): Promise<CardPayload> {
  const claimant = teamOf(v, claim.claimantTeamId);
  const opp = opponentOf(v, claim.claimantTeamId);
  const kickoff = v.scheduling.timeMin === null ? null : kickoffAt(v.scheduling.deadlineAt, v.scheduling.timeMin);
  const center: Body["center"] =
    claim.status === "open"
      ? { kicker: "YETKİLİ KARARI", big: "BEKLİYOR", small: claim.opponentResponse === "contest" ? `${opp.name} itiraz etti` : "ekran görüntüsü inceleniyor", tone: "pending" }
      : claim.status === "approved"
        ? { kicker: "HÜKMEN", big: forfeitScore(v, opp.id), small: "yetkili onayladı", tone: "bad" }
        : { kicker: "KARAR", big: "RED", small: "maç normal devam eder", tone: "off" };
  const body: Body = {
    title: "RAKİP GELMEDİ",
    center,
    highlight: side(v, claim.claimantTeamId),
    caption: `${claimant.name} bildirdi`,
    lines: {
      title: "Talep",
      items: [
        `${opp.name} kararlaştırılan saatte${kickoff ? ` (${clockTR(kickoff)})` : ""} gelmedi · ${NOSHOW_WAIT_MIN} dk beklendi`,
        ...(claim.note ? [`Not: ${claim.note}`] : []),
        ...(claim.status === "open" ? [`${opp.name} kaptanları Geldik / İtiraz diyebilir · yetkili ekran görüntüsüne bakıp karar verir`] : []),
        ...(claim.opponentResponse === "contest" ? [`${opp.name} "Geldik / İtiraz" dedi`] : []),
      ],
    },
  };
  return toCard(ctx, v, body, `🚫 ${vs(v)} · **${claimant.name}**: rakip gelmedi`, buildNoShowMessage(v, claim), "rakip gelmedi");
}
