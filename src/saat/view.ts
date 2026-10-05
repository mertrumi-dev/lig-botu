// Saat ayarlama görünümleri: haftalık "Saat Ayarla" mesajı, kaptanın maç paneli, teklif mesajı, saat formu, onay soruları,
// günün maçları kartı. Tek yerde üretilir; veritabanına dokunmaz.
// customId'ler: saat:ayarla:<lig> | saat:teklif:<maç> | saat:teklifform:<maç> | saat:kabul:<maç>:<teklif>
//               saat:hukmen:<maç> | saat:hukmenonay:<maç> | saat:ertele:<maç> | saat:erteleonay:<maç>
//               saat:ertelekabul:<maç> | saat:ertelered:<maç> (karşılıklı erteleme cevabı) | saat:gelmedi:<maç> | saat:gelmediform:<maç>
//               saat:geldik:<talep> | saat:gelmedionay:<talep> | saat:gelmedired:<talep> (rakip gelmedi) | saat:hukmengeri:<maç> | saat:ertelegeri:<maç> (yetkili geri alma)
//               saat:saatata:<maç> | saat:saatataform:<maç> (yetkili saat atar)

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  TimestampStyles,
  time,
  userMention,
} from "discord.js";
import type { Match } from "../db/matches.ts";
import type { NoShowClaim } from "../db/noshow.ts";
import type { MatchScheduling, Proposal } from "../db/scheduling.ts";
import type { TeamRef } from "../discord/captain.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../lig/validation.ts";
import { NOSHOW_WAIT_MIN, NOSHOW_WAIT_MS, POSTPONE_REQUEST_TTL_MS, PROPOSALS_PER_TEAM, TIME_OPTIONS, decideSettlement, formatTime, kickoffAt } from "./time.ts";

export const SAAT_IDS = {
  panel: (leagueId: number) => `saat:ayarla:${leagueId}`,
  propose: (matchId: number) => `saat:teklif:${matchId}`,
  proposeForm: (matchId: number) => `saat:teklifform:${matchId}`,
  accept: (matchId: number, proposalId: number) => `saat:kabul:${matchId}:${proposalId}`,
  forfeit: (matchId: number) => `saat:hukmen:${matchId}`,
  forfeitConfirm: (matchId: number) => `saat:hukmenonay:${matchId}`,
  postpone: (matchId: number) => `saat:ertele:${matchId}`,
  postponeConfirm: (matchId: number) => `saat:erteleonay:${matchId}`,
  postponeAccept: (matchId: number) => `saat:ertelekabul:${matchId}`,
  postponeReject: (matchId: number) => `saat:ertelered:${matchId}`,
  noShow: (matchId: number) => `saat:gelmedi:${matchId}`,
  noShowForm: (matchId: number) => `saat:gelmediform:${matchId}`,
  noShowContest: (claimId: number) => `saat:geldik:${claimId}`,
  noShowApprove: (claimId: number) => `saat:gelmedionay:${claimId}`,
  noShowReject: (claimId: number) => `saat:gelmedired:${claimId}`,
  undoForfeit: (matchId: number) => `saat:hukmengeri:${matchId}`,
  undoPostpone: (matchId: number) => `saat:ertelegeri:${matchId}`,
  staffTime: (matchId: number) => `saat:saatata:${matchId}`,
  staffTimeForm: (matchId: number) => `saat:saatataform:${matchId}`,
} as const;

export const SAAT_FIELDS = { time: "saat", screenshot: "goruntu", note: "not" } as const;
export const THREAD_RULE = "Yalnızca bu konudaki anlaşmalar geçerlidir; DM'de yapılan anlaşma kanıt sayılmaz.";

const FOOTER = "TYL Lig Botu";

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
  /** Önceki haftadan ertelenip bu haftaya kaydı ya da telafi günüyle kendi haftasına geri alındı (tekrar ertelenemez). */
  readonly isPostponed: boolean;
  /** Ertele butonu çıkar mı: ertelenmiş değil ve son hafta değil. */
  readonly canPostpone: boolean;
  /** Maç için sonuç bildirimi var mı (rakip gelmedi talebi açılamaz) */
  readonly reportExists: boolean;
  /** Açık "rakip gelmedi" talebi var mı */
  readonly noShowClaimOpen: boolean;
}

/** Kesin saat belli mi ve "rakip gelmedi" talebi açılabilir mi (saat + bekleme süresi geçti, sonuç bildirilmedi, açık talep yok). */
export function noShowAvailable(v: MatchView, now: Date): boolean {
  const s = v.scheduling;
  if ((s.status !== "agreed" && s.status !== "auto") || s.timeMin === null) return false;
  if (v.match.status !== "scheduled" || v.reportExists || v.noShowClaimOpen) return false;
  return now.getTime() >= kickoffAt(s.deadlineAt, s.timeMin).getTime() + NOSHOW_WAIT_MS;
}

export function noShowRow(v: MatchView): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.noShow(v.match.id)).setLabel("Rakip Gelmedi").setEmoji("🚫").setStyle(ButtonStyle.Danger),
  );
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
      return s.staffSet ? `🛠️ Saat yetkili tarafından belirlendi — maç saati **${formatTime(s.timeMin ?? 0)}**` : `✅ Anlaşıldı — maç saati **${formatTime(s.timeMin ?? 0)}**`;
    case "auto":
      return `🤝 Anlaşma olmadı — ilk tekliflerin ortası: **${formatTime(s.timeMin ?? 0)}**`;
    case "forfeit":
      return resolved ? `⚖️ Hükmen — **${resolved}** ${FORFEIT_SCORE}-0 kaybetti` : "⚖️ Hükmen";
    case "postponed":
      return `⏸️ Ertelendi (**${resolved ?? "?"}** tarafından) — sıradaki haftada oynanır`;
    case "expired":
      return "⏱️ Süre doldu — teklif gelmedi";
    default: {
      if (s.postponeRequestedBy !== null) {
        const req = teamOf(v, s.postponeRequestedBy);
        const until = new Date(new Date(s.postponeRequestedAt ?? s.deadlineAt).getTime() + POSTPONE_REQUEST_TTL_MS);
        return `⏸️ **${req.name}** erteleme istedi (kendi erteleme hakkından düşer) — rakip ${time(until, TimestampStyles.ShortTime)}'e kadar Kabul/Red demeli; cevapsız kalırsa maç yine ertelenir`;
      }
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
  return `Kalan hak — teklif **${PROPOSALS_PER_TEAM - r.proposalsUsed}**/${PROPOSALS_PER_TEAM} · hükmen **${Math.max(0, FORFEIT_RIGHTS_PER_HALF - r.forfeitUsed)}**/${FORFEIT_RIGHTS_PER_HALF} · erteleme **${Math.max(0, POSTPONE_RIGHTS_PER_HALF - r.postponeUsed)}**/${POSTPONE_RIGHTS_PER_HALF} (bu devre)`;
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
    if (noShowAvailable(v, new Date()) && components.length < 5) components.push(noShowRow(v));
  }
  if (views.length === 0) embed.setDescription("Bu hafta saat ayarlanacak maçın yok.");
  return { embeds: [embed], components };
}

// ---------------------------------------------------------------- Teklif mesajı (saat ayarlama kanalı)

export function buildProposalMessage(v: MatchView, proposal: Proposal, extendedTo: Date | null) {
  const from = teamOf(v, proposal.teamId);
  const to = opponentOf(v, proposal.teamId);
  const mentions = to.captainIds.map(userMention).join(" ");
  // Süre dolunca verilecek karar: rakip de teklif verdiyse ilk tekliflerin ortası, vermediyse hükmen.
  const ifSilent = decideSettlement(v.proposals, v.match.homeTeamId, v.match.awayTeamId);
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
        `⏱️ Süre: ${time(new Date(v.scheduling.deadlineAt), TimestampStyles.ShortTime)}${extendedTo ? " *(ilk teklif geç geldi, 30 dk uzatıldı)*" : ""} — ${ifSilent.kind === "auto" ? `cevapsız kalırsa ilk tekliflerin ortası (**${formatTime(ifSilent.timeMin)}**) yazılır.` : `cevapsız kalırsa **${to.name}** hükmen kaybeder.`}`,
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

function timeSelect(): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(SAAT_FIELDS.time)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(TIME_OPTIONS.map((min) => new StringSelectMenuOptionBuilder().setValue(String(min)).setLabel(formatTime(min))));
}

export function buildTimeModal(v: MatchView): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(SAAT_IDS.proposeForm(v.match.id))
    .setTitle(`Saat Teklifi — ${v.home.name} vs ${v.away.name}`.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel("Maç saati").setDescription("20:00 – 02:00 arası (Türkiye saati). Rakip kabul ederse kesinleşir.").setStringSelectMenuComponent(timeSelect()));
}

/** Yetkili "Saat Ata" formu: taraflar anlaşamadıysa (ya da saat değişmeliyse) yönetim saati doğrudan yazar. */
export function buildStaffTimeModal(v: MatchView): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(SAAT_IDS.staffTimeForm(v.match.id))
    .setTitle(`Saat Ata — ${v.home.name} vs ${v.away.name}`.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel("Maç saati (yetkili kararı)").setDescription("Kaptanların teklifleri yerine geçer; günün maçlarına düşer, iki takım da uyar.").setStringSelectMenuComponent(timeSelect()));
}

/** Konu mesajlarındaki yetkili satırı: Saat Ata. */
export function staffTimeRow(v: MatchView): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.staffTime(v.match.id)).setLabel("Saat Ata (yetkili)").setEmoji("🛠️").setStyle(ButtonStyle.Secondary),
  );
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
    .setTitle("⏸️ Erteleme isteyeceksin — emin misin?")
    .setDescription(
      [
        `**${opp.name}** kaptanlarına sorulur: **kabul ederse** maç hemen ertelenir; **reddederse ya da ${Math.round(POSTPONE_REQUEST_TTL_MS / 60_000)} dk cevap vermezse** yine ertelenir.`,
        "⚠️ Her iki durumda da **erteleme hakkı senden düşer** — talebi açan takım hakkını kullanmış sayılır.",
        "Maç sıradaki haftaya kayar; o hafta iki maçın olur ve ertelenen maç **tekrar ertelenemez**.",
        `Bu devre erteleme hakkın: **${POSTPONE_RIGHTS_PER_HALF - r.postponeUsed}**/${POSTPONE_RIGHTS_PER_HALF} → kullanırsan **${POSTPONE_RIGHTS_PER_HALF - r.postponeUsed - 1}** kalır.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.postponeConfirm(v.match.id)).setLabel("Evet, erteleme iste").setEmoji("⏸️").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

/** Karşılıklı erteleme talebi (rakip kaptanlara). */
export function buildPostponeRequestMessage(v: MatchView, requesterTeamId: number, until: Date) {
  const req = teamOf(v, requesterTeamId);
  const opp = opponentOf(v, requesterTeamId);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle(`⏸️ Erteleme talebi — ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription(
      [
        `**${req.name}** maçı sıradaki haftaya ertelemek istiyor.`,
        `**${opp.name}** kaptanları: **Kabul Et** → maç hemen ertelenir · **Reddet** → yine ertelenir, beklemeden. Her durumda erteleme hakkı **${req.name}** takımından düşer.`,
        `⏱️ ${time(until, TimestampStyles.ShortTime)}'e kadar cevap gelmezse maç yine ertelenir.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SAAT_IDS.postponeAccept(v.match.id)).setLabel("Kabul Et (karşılıklı)").setEmoji("🤝").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(SAAT_IDS.postponeReject(v.match.id)).setLabel("Reddet").setEmoji("❌").setStyle(ButtonStyle.Secondary),
  );
  return { content: opp.captainIds.map(userMention).join(" "), embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Rakip gelmedi

export function buildNoShowModal(v: MatchView): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(SAAT_IDS.noShowForm(v.match.id))
    .setTitle("Rakip Gelmedi")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oda ekran görüntüsü")
        .setDescription("Oyuncu listesi ve saat görünsün (zorunlu, 1 dosya).")
        // Discord'da zorunlu değil: dosya alanını göstermeyen eski uygulamalarda zorunlu alan formu "Bir hata oluştu" diye
        // takıyordu (kayıtta 2026-10-04 yaşandı). Ekran görüntüsü zorunluluğunu bot denetler.
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(SAAT_FIELDS.screenshot).setMinValues(0).setMaxValues(1).setRequired(false)),
      new LabelBuilder()
        .setLabel("Not")
        .setDescription("İsteğe bağlı: ne oldu?")
        .setTextInputComponent(new TextInputBuilder().setCustomId(SAAT_FIELDS.note).setStyle(TextInputStyle.Paragraph).setMaxLength(300).setRequired(false)),
    );
}

export function buildNoShowMessage(v: MatchView, claim: NoShowClaim) {
  const claimant = teamOf(v, claim.claimantTeamId);
  const opp = opponentOf(v, claim.claimantTeamId);
  const kickoff = v.scheduling.timeMin === null ? null : kickoffAt(v.scheduling.deadlineAt, v.scheduling.timeMin);
  const status =
    claim.status === "open"
      ? `${claim.opponentResponse === "contest" ? `✋ **${opp.name}** "Geldik / İtiraz" dedi · ` : ""}⏳ Yetkili kararı bekliyor`
      : claim.status === "approved"
        ? `✅ Onaylandı — **${opp.name}** hükmen kaybetti (${FORFEIT_SCORE}-0)`
        : "❌ Reddedildi — maç normal devam eder";
  const embed = new EmbedBuilder()
    .setColor(claim.status === "open" ? UI_COLORS.error : claim.status === "approved" ? UI_COLORS.success : UI_COLORS.neutral)
    .setTitle(`🚫 Rakip gelmedi — ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription(
      [
        `**${claimant.name}**: rakip **${opp.name}** kararlaştırılan saatte${kickoff ? ` (${time(kickoff, TimestampStyles.ShortTime)})` : ""} ${NOSHOW_WAIT_MIN} dakika beklendi, gelmedi.`,
        ...(claim.note ? [`Not: ${claim.note}`] : []),
        `**${opp.name}** kaptanları 10 dakika içinde **Geldik / İtiraz** diyebilir; yetkili ekran görüntüsüne bakıp karar verir.`,
        "",
        status,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (claim.status === "open") {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(SAAT_IDS.noShowContest(claim.id)).setLabel("Geldik / İtiraz (rakip)").setEmoji("✋").setStyle(ButtonStyle.Secondary).setDisabled(claim.opponentResponse === "contest"),
        new ButtonBuilder().setCustomId(SAAT_IDS.noShowApprove(claim.id)).setLabel("Hükmen Onayla (yetkili)").setEmoji("⚖️").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(SAAT_IDS.noShowReject(claim.id)).setLabel("Reddet (yetkili)").setEmoji("❌").setStyle(ButtonStyle.Secondary),
      ),
    );
  }
  return { content: opp.captainIds.map(userMention).join(" "), embeds: [embed], components };
}

// ---------------------------------------------------------------- Maç konusu (thread)

/** Konunun ilk mesajı: maç bilgisi, kural ve butonlar (kaptanlar etiketlenir → konuya eklenir). */
export function buildThreadOpening(v: MatchView) {
  const captains = [...v.home.captainIds, ...v.away.captainIds].map(userMention).join(" ");
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`🕘 ${v.home.name} 🆚 ${v.away.name}`)
    .setDescription(
      [
        `**${v.leagueName}** · ${weekLabel(v)}`,
        `Saat teklifleri, kabul ve erteleme talebi bu konuda konuşulur. Butonlar iki takımın kaptanları içindir; taraflar anlaşamazsa yetkili **Saat Ata** ile saati belirler. **Rakip Gelmedi** ise maç saatinden ${NOSHOW_WAIT_MIN} dk sonra saat kanalındaki **Saat Ayarla** panelinde çıkar.`,
        statusLine(v),
        `-# ${THREAD_RULE}`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  return { content: captains, embeds: [embed], components: [actionRow(v, null), staffTimeRow(v)] };
}

/** Konunun kapanış mesajı: son durum + yetkili butonu (hükmen/erteleme → geri al; saatli ya da teklifsiz kapanmış maç → Saat Ata). */
export function buildThreadClosing(v: MatchView) {
  const s = v.scheduling;
  const embed = new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle("Maç durumu").setDescription(statusLine(v)).setFooter({ text: FOOTER }).setTimestamp();
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (s.status === "forfeit") {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(SAAT_IDS.undoForfeit(v.match.id)).setLabel("Hükmeni Geri Al (yetkili)").setEmoji("↩️").setStyle(ButtonStyle.Secondary)));
  } else if (s.status === "postponed") {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(SAAT_IDS.undoPostpone(v.match.id)).setLabel("Ertelemeyi Geri Al (yetkili)").setEmoji("↩️").setStyle(ButtonStyle.Secondary)));
  } else if ((s.status === "agreed" || s.status === "auto" || s.status === "expired") && v.match.status === "scheduled") {
    components.push(staffTimeRow(v));
  }
  return { embeds: [embed], components };
}

// ---------------------------------------------------------------- Günün maçları kartı

export type DailyKind = { kind: "time"; timeMin: number; auto: boolean; staff?: boolean } | { kind: "postponed"; byTeamName: string };

export function buildDailyMatchMessage(leagueName: string, round: number, homeName: string, awayName: string, info: DailyKind) {
  const embed = new EmbedBuilder().setTitle(`${homeName} - ${awayName}`).setFooter({ text: `${leagueName} · ${round}. Hafta` }).setTimestamp();
  if (info.kind === "time") {
    const note = info.staff ? "\n*(saat yetkili tarafından belirlendi)*" : info.auto ? "\n*(anlaşma olmadı; ilk tekliflerin ortası)*" : "";
    embed.setColor(UI_COLORS.success).setDescription(`Maç saati : **${formatTime(info.timeMin)}**${note}`);
  } else {
    embed.setColor(UI_COLORS.warning).setDescription(`⏸️ **Ertelendi** — ${info.byTeamName} tarafından. Sıradaki hafta oynanır.`);
  }
  return { embeds: [embed] };
}
