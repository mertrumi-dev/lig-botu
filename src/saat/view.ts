// Saat ayarlama görünümleri: haftalık "Saat Ayarla" mesajı, kaptanın maç paneli, teklif mesajı, saat formu, onay soruları,
// günün maçları kartı. Tek yerde üretilir; veritabanına dokunmaz.
// customId'ler: saat:ayarla:<lig> | saat:teklif:<maç> | saat:teklifform:<maç> | saat:kabul:<maç>:<teklif>
//               saat:hukmen:<maç> | saat:hukmenonay:<maç> | saat:ertele:<maç> | saat:erteleonay:<maç>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TimestampStyles,
  time,
  userMention,
} from "discord.js";
import type { Match } from "../db/matches.ts";
import type { MatchScheduling, Proposal } from "../db/scheduling.ts";
import type { TeamRef } from "../discord/captain.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../lig/validation.ts";
import { PROPOSALS_PER_TEAM, TIME_OPTIONS, formatTime } from "./time.ts";

export const SAAT_IDS = {
  panel: (leagueId: number) => `saat:ayarla:${leagueId}`,
  propose: (matchId: number) => `saat:teklif:${matchId}`,
  proposeForm: (matchId: number) => `saat:teklifform:${matchId}`,
  accept: (matchId: number, proposalId: number) => `saat:kabul:${matchId}:${proposalId}`,
  forfeit: (matchId: number) => `saat:hukmen:${matchId}`,
  forfeitConfirm: (matchId: number) => `saat:hukmenonay:${matchId}`,
  postpone: (matchId: number) => `saat:ertele:${matchId}`,
  postponeConfirm: (matchId: number) => `saat:erteleonay:${matchId}`,
} as const;

export const SAAT_FIELDS = { time: "saat" } as const;

const FOOTER = "TPL Lig Botu";

export interface TeamRights {
  readonly proposalsUsed: number;
  readonly forfeitUsed: number;
  readonly postponeUsed: number;
}

/** Bir maçın saat ayarlama görünümü için gereken her şey. */
export interface MatchView {
  readonly leagueName: string;
  readonly match: Match;
  readonly scheduling: MatchScheduling;
  readonly proposals: readonly Proposal[];
  readonly home: TeamRef;
  readonly away: TeamRef;
  readonly rights: { readonly home: TeamRights; readonly away: TeamRights };
  /** Önceki haftadan ertelenip bu haftaya kaydı (tekrar ertelenemez). */
  readonly isPostponed: boolean;
  /** Ertele butonu çıkar mı: ertelenmiş değil ve son hafta değil. */
  readonly canPostpone: boolean;
}

export function teamOf(v: MatchView, teamId: number): TeamRef {
  return teamId === v.home.id ? v.home : v.away;
}

export function opponentOf(v: MatchView, teamId: number): TeamRef {
  return teamId === v.home.id ? v.away : v.home;
}

export function rightsOf(v: MatchView, teamId: number): TeamRights {
  return teamId === v.home.id ? v.rights.home : v.rights.away;
}

export function latestProposal(v: MatchView): Proposal | undefined {
  return v.proposals.at(-1);
}

/** Sıra kimde: bekleyen teklif varsa onu yanıtlayacak (rakip) takım; teklif yoksa iki taraf da serbest (null). */
export function turnTeamId(v: MatchView): number | null {
  const last = latestProposal(v);
  if (!last) return null;
  return last.teamId === v.home.id ? v.away.id : v.home.id;
}

/** Takım bu maçta şu an işlem yapabilir mi? (açık + sıra onda ya da kimsede) */
export function canAct(v: MatchView, teamId: number): boolean {
  const turn = turnTeamId(v);
  return v.scheduling.status === "open" && (turn === null || turn === teamId);
}

function weekLabel(v: MatchView): string {
  return v.isPostponed ? `${v.match.round}. haftadan ertelenen maç` : `${v.match.playRound}. hafta maçı`;
}

/** Maçın durum satırı (panelde ve teklif mesajında). */
export function statusLine(v: MatchView): string {
  const s = v.scheduling;
  const resolved = s.resolvedTeamId === null ? null : teamOf(v, s.resolvedTeamId).name;
  switch (s.status) {
    case "agreed":
      return `✅ Anlaşıldı — maç saati **${formatTime(s.timeMin ?? 0)}**`;
    case "auto":
      return `🤝 Anlaşma olmadı — ilk tekliflerin ortası: **${formatTime(s.timeMin ?? 0)}**`;
    case "forfeit":
      return resolved ? `⚖️ Hükmen — **${resolved}** ${FORFEIT_SCORE}-0 kaybetti` : "⚖️ Hükmen";
    case "postponed":
      return `⏸️ Ertelendi (**${resolved ?? "?"}** tarafından) — sıradaki haftada oynanır`;
    case "expired":
      return "⏱️ Süre doldu — teklif gelmedi";
    default: {
      const last = latestProposal(v);
      if (!last) return `⏳ Henüz teklif yok · süre ${time(new Date(s.deadlineAt), TimestampStyles.ShortTime)}`;
      const from = teamOf(v, last.teamId);
      const to = opponentOf(v, last.teamId);
      return `📨 Bekleyen teklif: **${formatTime(last.timeMin)}** (${from.name}) — **${to.name}** yanıtlamalı · süre ${time(new Date(s.deadlineAt), TimestampStyles.ShortTime)}`;
    }
  }
}

function rightsLine(v: MatchView, teamId: number): string {
  const r = rightsOf(v, teamId);
  return `Kalan hak — teklif **${PROPOSALS_PER_TEAM - r.proposalsUsed}**/${PROPOSALS_PER_TEAM} · hükmen **${FORFEIT_RIGHTS_PER_HALF - r.forfeitUsed}**/${FORFEIT_RIGHTS_PER_HALF} · erteleme **${POSTPONE_RIGHTS_PER_HALF - r.postponeUsed}**/${POSTPONE_RIGHTS_PER_HALF} (bu devre)`;
}

// ---------------------------------------------------------------- Haftalık başlangıç mesajı

export function buildScheduleStartMessage(leagueName: string, leagueId: number, round: number, deadline: Date, postponedLines: readonly string[]) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`⏰ ${round}. Hafta Saat Ayarlama Başladı`)
    .setDescription(
      [
        `**${leagueName}** · kaptanlar bu haftaki maçın saatini burada belirler.`,
        "",
        "**Saat Ayarla** butonuna bas; maçın çıkar. **Saat Teklifi Gönder** ile 20:00–02:00 arası bir saat seç, rakip kaptanlar etiketlenir;",
        "**Kabul Et** ya da yeni saat gönderirler. Takım başına 3 teklif hakkı; ikisi de biterse ilk tekliflerin ortası yazılır.",
        `⏱️ Süre: ${time(deadline, TimestampStyles.ShortTime)} — tek taraf teklif verip cevap alamazsa cevapsız taraf hükmen kaybeder (${FORFEIT_SCORE}-0). İlk teklif son 30 dakikada gelirse süre 30 dk uzar.`,
        ...(postponedLines.length > 0 ? ["", "⏸️ Bu hafta oynanacak ertelenen maçlar:", ...postponedLines.map((l) => `• ${l}`)] : []),
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.panel(leagueId)).setLabel("Saat Ayarla").setEmoji("⏰").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Butonlar

/** Maç için işlem butonları; `forTeamId` basacak takımın hakkına göre pasifleşir (public mesajda null → hepsi açık). */
export function actionRow(v: MatchView, forTeamId: number | null): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>();
  const last = latestProposal(v);
  const rights = forTeamId === null ? null : rightsOf(v, forTeamId);
  if (last && (forTeamId === null || last.teamId !== forTeamId)) {
    row.addComponents(
      new ButtonBuilder().setCustomId(SAAT_IDS.accept(v.match.id, last.id)).setLabel(`Kabul Et (${formatTime(last.timeMin)})`).setEmoji("✅").setStyle(ButtonStyle.Success),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(SAAT_IDS.propose(v.match.id))
      .setLabel("Saat Teklifi Gönder")
      .setEmoji("🕘")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(rights !== null && rights.proposalsUsed >= PROPOSALS_PER_TEAM),
    new ButtonBuilder()
      .setCustomId(SAAT_IDS.forfeit(v.match.id))
      .setLabel("Hükmen Ver")
      .setEmoji("⚖️")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(rights !== null && rights.forfeitUsed >= FORFEIT_RIGHTS_PER_HALF),
  );
  if (v.canPostpone) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(SAAT_IDS.postpone(v.match.id))
        .setLabel("Ertele")
        .setEmoji("⏸️")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(rights !== null && rights.postponeUsed >= POSTPONE_RIGHTS_PER_HALF),
    );
  }
  return row;
}

// ---------------------------------------------------------------- Kaptan paneli (kişiye özel)

export function buildCaptainPanel(round: number, views: readonly MatchView[], myTeamId: number) {
  const embed = new EmbedBuilder().setColor(UI_COLORS.info).setTitle(`⏰ ${round}. Hafta — Saat Ayarlama`).setFooter({ text: FOOTER });
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  for (const v of views) {
    const opp = opponentOf(v, myTeamId);
    const captains = opp.captainIds.map(userMention).join(" ");
    const mine = canAct(v, myTeamId);
    embed.addFields({
      name: `${v.isPostponed ? `⏸️ ${v.match.round}. haftadan ertelenen maç` : `${v.match.playRound}. hafta`} — rakip: ${opp.name}`,
      value: [
        `Kaptanlar: ${captains || "—"}`,
        statusLine(v),
        ...(v.scheduling.status === "open" ? [rightsLine(v, myTeamId)] : []),
        ...(v.scheduling.status === "open" && !mine ? [`⏳ Sıra **${opp.name}**'de: teklifini kabul edene ya da yeni saat gönderene kadar bekle.`] : []),
      ].join("\n").slice(0, 1024),
    });
    if (mine && components.length < 5) components.push(actionRow(v, myTeamId));
  }
  if (views.length === 0) embed.setDescription("Bu hafta saat ayarlanacak maçın yok.");
  return { embeds: [embed], components };
}

// ---------------------------------------------------------------- Teklif mesajı (saat ayarlama kanalı)

export function buildProposalMessage(v: MatchView, proposal: Proposal, extendedTo: Date | null) {
  const from = teamOf(v, proposal.teamId);
  const to = opponentOf(v, proposal.teamId);
  const mentions = to.captainIds.map(userMention).join(" ");
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle(`🕘 ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription(
      [
        `**${v.leagueName}** · ${weekLabel(v)}`,
        "",
        `**${from.name}** maç saati olarak **${formatTime(proposal.timeMin)}** teklif etti.`,
        `**${to.name}** kaptanları: **Kabul Et** ya da **Saat Teklifi Gönder** ile yeni saat verin.`,
        "",
        `Teklif hakkı: ${v.home.name} ${v.rights.home.proposalsUsed}/${PROPOSALS_PER_TEAM} · ${v.away.name} ${v.rights.away.proposalsUsed}/${PROPOSALS_PER_TEAM}`,
        `⏱️ Süre: ${time(new Date(v.scheduling.deadlineAt), TimestampStyles.ShortTime)}${extendedTo ? " *(ilk teklif geç geldi, 30 dk uzatıldı)*" : ""} — cevapsız kalırsa **${to.name}** hükmen kaybeder.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return { content: mentions, embeds: [embed], components: [actionRow(v, null)] };
}

/** Karara bağlanan maçın teklif mesajı: butonlar kalkar, sonuç satırı eklenir. */
export function buildResolvedProposalMessage(v: MatchView) {
  const color = v.scheduling.status === "agreed" || v.scheduling.status === "auto" ? UI_COLORS.success : UI_COLORS.neutral;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`🕘 ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription([`**${v.leagueName}** · ${weekLabel(v)}`, "", statusLine(v)].join("\n"))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return { content: "", embeds: [embed], components: [] };
}

/** Eski teklif mesajı: yeni teklif geldi, butonlar kalkar. */
export function buildSupersededProposalMessage(v: MatchView, proposal: Proposal) {
  const from = teamOf(v, proposal.teamId);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.neutral)
    .setTitle(`🕘 ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription([`**${v.leagueName}** · ${weekLabel(v)}`, "", `~~${from.name}: ${formatTime(proposal.timeMin)}~~ — yeni teklif gönderildi (aşağıda).`].join("\n"))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return { content: "", embeds: [embed], components: [] };
}

// ---------------------------------------------------------------- Saat formu

export function buildTimeModal(v: MatchView): ModalBuilder {
  const select = new StringSelectMenuBuilder()
    .setCustomId(SAAT_FIELDS.time)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(TIME_OPTIONS.map((min) => new StringSelectMenuOptionBuilder().setValue(String(min)).setLabel(formatTime(min))));
  return new ModalBuilder()
    .setCustomId(SAAT_IDS.proposeForm(v.match.id))
    .setTitle(`Saat Teklifi — ${v.home.name} vs ${v.away.name}`.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel("Maç saati").setDescription("20:00 – 02:00 arası (Türkiye saati). Rakip kabul ederse kesinleşir.").setStringSelectMenuComponent(select));
}

// ---------------------------------------------------------------- Onay soruları (Hükmen Ver / Ertele)

export function buildForfeitConfirm(v: MatchView, myTeamId: number) {
  const me = teamOf(v, myTeamId);
  const opp = opponentOf(v, myTeamId);
  const r = rightsOf(v, myTeamId);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle("⚖️ Hükmen vereceksin — emin misin?")
    .setDescription(
      [
        `**${opp.name} ${FORFEIT_SCORE} - 0 ${me.name}** olarak sonuç kanalına yazılır; geri alınamaz.`,
        `Bu devre hükmen hakkın: **${FORFEIT_RIGHTS_PER_HALF - r.forfeitUsed}** → **${FORFEIT_RIGHTS_PER_HALF - r.forfeitUsed - 1}** kalır.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.forfeitConfirm(v.match.id)).setLabel("Evet, hükmen ver").setEmoji("⚖️").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

export function buildPostponeConfirm(v: MatchView, myTeamId: number) {
  const opp = opponentOf(v, myTeamId);
  const r = rightsOf(v, myTeamId);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("⏸️ Maçı erteleyeceksin — emin misin?")
    .setDescription(
      [
        `**${opp.name}** ile maç sıradaki haftaya kayar; o hafta iki maçın olur ve ertelenen maç **tekrar ertelenemez**.`,
        `Bu devre erteleme hakkın: **${POSTPONE_RIGHTS_PER_HALF - r.postponeUsed}** → **${POSTPONE_RIGHTS_PER_HALF - r.postponeUsed - 1}** kalır.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.postponeConfirm(v.match.id)).setLabel("Evet, ertele").setEmoji("⏸️").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Günün maçları kartı

export type DailyKind = { kind: "time"; timeMin: number; auto: boolean } | { kind: "postponed"; byTeamName: string };

export function buildDailyMatchMessage(leagueName: string, round: number, homeName: string, awayName: string, info: DailyKind) {
  const embed = new EmbedBuilder().setTitle(`${homeName} - ${awayName}`).setFooter({ text: `${leagueName} · ${round}. Hafta` }).setTimestamp();
  if (info.kind === "time") {
    embed.setColor(UI_COLORS.success).setDescription(`Maç saati : **${formatTime(info.timeMin)}**${info.auto ? "\n*(anlaşma olmadı; ilk tekliflerin ortası)*" : ""}`);
  } else {
    embed.setColor(UI_COLORS.warning).setDescription(`⏸️ **Ertelendi** — ${info.byTeamName} tarafından. Sıradaki hafta oynanır.`);
  }
  return { embeds: [embed] };
}
