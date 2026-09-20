// Saat ayarlama akışı: hafta paylaşılınca kaptanlar "Saat Ayarla" ile maçını görür → saat teklifi (20:00–02:00) → rakip kaptanlar
// etiketlenir → Kabul Et / yeni teklif / Hükmen Ver / Ertele. Kesinleşen saat günün maçları kanalına, hükmen sonuç kanalına düşer.
// customId'ler: saat:ayarla:<lig> | saat:teklif:<maç> | saat:teklifform:<maç> | saat:kabul:<maç>:<teklif>
//               saat:hukmen:<maç> | saat:hukmenonay:<maç> | saat:ertele:<maç> | saat:erteleonay:<maç>
// Yalnızca iki takımın C1/C2 kaptanları işlem yapar; süre dolunca (20:00 / 20:30) butonlar kapanır, karar scheduler'da verilir.

import { TimestampStyles, time, type ActionRowBuilder, type ButtonBuilder, type ButtonInteraction, type EmbedBuilder, type MessageComponentInteraction, type ModalSubmitInteraction } from "discord.js";
import { findActiveLeagueForTeam, findLeagueById } from "../../db/leagues.ts";
import { SchedulingError, acceptProposal, addProposal, resolveForfeit, resolvePostpone } from "../../db/scheduling.ts";
import { FORFEIT_RIGHTS_PER_HALF, FORFEIT_SCORE, POSTPONE_RIGHTS_PER_HALF } from "../../lig/validation.ts";
import { log } from "../../logger.ts";
import { afterForfeit, applyAuto, closeProposalMessage, postDailyMatch, postForfeitResult, sendProposalMessage } from "../../saat/flow.ts";
import { loadMatchView, loadTeamViews } from "../../saat/state.ts";
import { EXTEND_BY_MS, EXTEND_WITHIN_MS, PROPOSALS_PER_TEAM, formatTime, middleTime, parseTimeOption } from "../../saat/time.ts";
import {
  SAAT_FIELDS,
  SAAT_IDS,
  buildCaptainPanel,
  buildForfeitConfirm,
  buildPostponeConfirm,
  buildTimeModal,
  opponentOf,
  rightsOf,
  statusLine,
  teamOf,
  turnTeamId,
  type MatchView,
} from "../../saat/view.ts";
import { audit } from "../audit.ts";
import { captainContext, type CaptainContext } from "../captain.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { SAAT_IDS };

type Replyable = MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">;
type Payload = { embeds: EmbedBuilder[]; components?: ActionRowBuilder<ButtonBuilder>[] };

const NOT_CAPTAIN = msg.error("Saat ayarlamayı yalnızca takım kaptanları (C1/C2) yapabilir.", "Kaptan değilsin");

async function respond(interaction: Replyable, payload: Payload): Promise<void> {
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, ...EPHEMERAL });
}

export const saatHandler: ComponentHandler = {
  prefix: "saat",
  async execute(interaction, ctx) {
    const [, action, a1, a2] = interaction.customId.split(":");
    const n1 = a1 ? Number.parseInt(a1, 10) : Number.NaN;
    const n2 = a2 ? Number.parseInt(a2, 10) : Number.NaN;

    if (action === "ayarla" && interaction.isButton() && Number.isInteger(n1)) return handlePanel(interaction, ctx, n1);
    if (action === "teklif" && interaction.isButton() && Number.isInteger(n1)) return handleProposeButton(interaction, ctx, n1);
    if (action === "teklifform" && interaction.isModalSubmit() && Number.isInteger(n1)) return handleProposeForm(interaction, ctx, n1);
    if (action === "kabul" && interaction.isButton() && Number.isInteger(n1) && Number.isInteger(n2)) return handleAccept(interaction, ctx, n1, n2);
    if (action === "hukmen" && interaction.isButton() && Number.isInteger(n1)) return handleForfeitAsk(interaction, ctx, n1);
    if (action === "hukmenonay" && interaction.isButton() && Number.isInteger(n1)) return handleForfeit(interaction, ctx, n1);
    if (action === "ertele" && interaction.isButton() && Number.isInteger(n1)) return handlePostponeAsk(interaction, ctx, n1);
    if (action === "erteleonay" && interaction.isButton() && Number.isInteger(n1)) return handlePostpone(interaction, ctx, n1);

    log.warn("Geçersiz saat customId", { customId: interaction.customId, userId: interaction.user.id });
    await respond(interaction, msg.error("Bu buton geçerli değil."));
  },
};

// ---------------------------------------------------------------- Ortak kontrol

interface Acting {
  readonly cap: CaptainContext;
  readonly view: MatchView;
}

/** Basan kişi bu maçın kaptanı mı ve maç hâlâ saat ayarlamaya açık mı? Değilse cevap verilmiş, null döner. */
async function requireOpenMatch(interaction: Replyable, ctx: AppContext, matchId: number): Promise<Acting | null> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  const view = cap ? loadMatchView(ctx, matchId) : null;
  let reject: Payload | null = null;
  if (!cap) reject = NOT_CAPTAIN;
  else if (!view) reject = msg.error("Bu maç için saat ayarlama bulunamadı.");
  else if (view.match.homeTeamId !== cap.teamId && view.match.awayTeamId !== cap.teamId) reject = msg.error("Bu maç senin takımının maçı değil.", "Yetki yok");
  else if (view.scheduling.status !== "open") reject = msg.info("Bu maçın saat ayarlaması kapandı", statusLine(view));
  else if (view.match.status !== "scheduled") reject = msg.info("Bu maç sonuçlanmış", "Saat ayarlaması gerekmiyor.");
  else if (Date.now() >= new Date(view.scheduling.deadlineAt).getTime()) reject = msg.error("Saat ayarlama süresi doldu; karar birazdan otomatik verilecek.", "Süre doldu");
  else if (turnTeamId(view) !== null && turnTeamId(view) !== cap.teamId) {
    // Sıra tabanlı: teklif gönderen takım, rakip yanıtlayana kadar (kabul / yeni teklif / hükmen / ertele) hiçbir işlem yapamaz.
    reject = msg.error(
      `Takımının teklifi bekleniyor; **${opponentOf(view, cap.teamId).name}** kaptanları kabul edene ya da yeni saat gönderene kadar bu maçta işlem yapamazsın. Teklif mesajındaki butonlar rakip kaptanlar içindir.`,
      "Sıra rakipte",
    );
  }
  if (reject || !cap || !view) {
    await respond(interaction, reject ?? NOT_CAPTAIN);
    return null;
  }
  return { cap, view };
}

// ---------------------------------------------------------------- Panel

async function handlePanel(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const cap = captainContext(ctx, interaction.guildId, interaction.user.id);
  if (!cap) return void (await respond(interaction, NOT_CAPTAIN));
  const league = findLeagueById(ctx.db, leagueId);
  const mine = findActiveLeagueForTeam(ctx.db, cap.seasonId, cap.teamId);
  if (!league || league.status !== "active" || mine?.id !== league.id) {
    return void (await respond(interaction, msg.error("Takımın bu ligde değil ya da lig bitti.", "Maç bulunamadı")));
  }
  const views = loadTeamViews(ctx, league, cap.teamId);
  await respond(interaction, buildCaptainPanel(league.lastPostedRound, views, cap.teamId));
}

// ---------------------------------------------------------------- Saat teklifi

async function handleProposeButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  const r = rightsOf(acting.view, acting.cap.teamId);
  if (r.proposalsUsed >= PROPOSALS_PER_TEAM) {
    return void (await respond(interaction, msg.error(`Bu maç için ${PROPOSALS_PER_TEAM} teklif hakkını kullandın. Rakibin teklifini kabul edebilirsin.`, "Teklif hakkın bitti")));
  }
  await interaction.showModal(buildTimeModal(acting.view));
}

async function handleProposeForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  const timeMin = parseTimeOption(interaction.fields.getStringSelectValues(SAAT_FIELDS.time)[0]);
  if (timeMin === null) return void (await interaction.editReply(msg.error("Geçerli bir saat seçilmedi.", "Teklif gönderilemedi")));

  let result;
  try {
    result = addProposal(ctx.db, matchId, acting.cap.teamId, timeMin, interaction.user.id, {
      perTeam: PROPOSALS_PER_TEAM, now: new Date(), extendWithinMs: EXTEND_WITHIN_MS, extendByMs: EXTEND_BY_MS,
    });
  } catch (err) {
    if (err instanceof SchedulingError) return void (await interaction.editReply(msg.error(err.message, "Teklif gönderilemedi")));
    throw err;
  }
  const view = loadMatchView(ctx, matchId)!;
  const opp = opponentOf(view, acting.cap.teamId);
  log.info("Saat teklifi gönderildi", { matchId, teamId: acting.cap.teamId, timeMin, by: interaction.user.id, extended: Boolean(result.extendedTo), exhausted: result.exhausted });

  if (result.exhausted) {
    // İki takım da 3 teklifi bitirdi: anlaşma yok, ilk tekliflerin ortası.
    const first = (teamId: number) => view.proposals.find((p) => p.teamId === teamId)!.timeMin;
    const mid = middleTime(first(view.match.homeTeamId), first(view.match.awayTeamId));
    await applyAuto(ctx, interaction.guild, matchId, mid);
    return void (await interaction.editReply(
      msg.warning("Anlaşma olmadı — saat otomatik belirlendi", `İki takım da ${PROPOSALS_PER_TEAM} teklifini bitirdi. İlk tekliflerin ortası **${formatTime(mid)}** günün maçlarına yazıldı.`),
    ));
  }

  const warning = await sendProposalMessage(ctx, interaction.guild, acting.view, view, result.proposal, result.extendedTo);
  const done = ui.success(
    `Teklif gönderildi: ${formatTime(timeMin)}`,
    [
      `**${opp.name}** kaptanları etiketlendi; kabul ederse maç saati kesinleşir.`,
      `Kalan teklif hakkın: **${PROPOSALS_PER_TEAM - rightsOf(view, acting.cap.teamId).proposalsUsed}**/${PROPOSALS_PER_TEAM}`,
      ...(result.extendedTo ? [`⏱️ İlk teklif son 30 dakikada geldi; süre 30 dk uzatıldı → ${time(result.extendedTo, TimestampStyles.ShortTime)}.`] : []),
    ].join("\n"),
  );
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
}

// ---------------------------------------------------------------- Kabul

async function handleAccept(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number, proposalId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  let accepted;
  try {
    accepted = acceptProposal(ctx.db, matchId, proposalId, acting.cap.teamId, interaction.user.id);
  } catch (err) {
    if (err instanceof SchedulingError) return void (await interaction.editReply(msg.error(err.message, "Kabul edilemedi")));
    throw err;
  }
  const view = loadMatchView(ctx, matchId)!;
  log.info("Saat teklifi kabul edildi", { matchId, teamId: acting.cap.teamId, timeMin: accepted.timeMin, by: interaction.user.id });
  const warning = await postDailyMatch(ctx, interaction.guild, view, { kind: "time", timeMin: accepted.timeMin, auto: false });
  await closeProposalMessage(interaction.guild, view);
  const done = ui.success(`Maç saati kesinleşti: ${formatTime(accepted.timeMin)}`, `**${view.home.name} - ${view.away.name}** günün maçlarına yazıldı.`);
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
}

// ---------------------------------------------------------------- Hükmen

async function handleForfeitAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (rightsOf(acting.view, acting.cap.teamId).forfeitUsed >= FORFEIT_RIGHTS_PER_HALF) {
    return void (await respond(interaction, msg.error(`Bu devrede ${FORFEIT_RIGHTS_PER_HALF} hükmen hakkını kullandın.`, "Hükmen hakkın bitti")));
  }
  await respond(interaction, buildForfeitConfirm(acting.view, acting.cap.teamId));
}

async function handleForfeit(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (rightsOf(acting.view, acting.cap.teamId).forfeitUsed >= FORFEIT_RIGHTS_PER_HALF) {
    return void (await interaction.editReply(msg.error(`Bu devrede ${FORFEIT_RIGHTS_PER_HALF} hükmen hakkını kullandın.`, "Hükmen hakkın bitti")));
  }
  if (!resolveForfeit(ctx.db, matchId, acting.cap.teamId, interaction.user.id, FORFEIT_SCORE)) {
    return void (await interaction.editReply(msg.info("Bu maç az önce karara bağlandı", statusLine(loadMatchView(ctx, matchId) ?? acting.view))));
  }
  const view = loadMatchView(ctx, matchId)!;
  const me = teamOf(view, acting.cap.teamId);
  const opp = opponentOf(view, acting.cap.teamId);
  log.info("Hükmen verildi", { matchId, teamId: me.id, by: interaction.user.id });
  const warning = await postForfeitResult(ctx, interaction.guild, matchId);
  await closeProposalMessage(interaction.guild, view);
  await afterForfeit(ctx, interaction.guild, matchId, me.id);
  const done = ui.success("Hükmen verildi", `**${opp.name} ${FORFEIT_SCORE} - 0 ${me.name}** sonuç kanalına yazıldı.`);
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
  await audit(ctx, interaction.guild, {
    action: "Hükmen verildi (kaptan)",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [`**Lig:** ${view.leagueName} · ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name} · hükmen veren: **${me.name}**`],
  });
}

// ---------------------------------------------------------------- Erteleme

async function handlePostponeAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (!acting.view.canPostpone) {
    return void (await respond(interaction, msg.error(acting.view.isPostponed ? "Ertelenen maç tekrar ertelenemez." : "Son haftada erteleme yapılamaz.", "Ertelenemez")));
  }
  if (rightsOf(acting.view, acting.cap.teamId).postponeUsed >= POSTPONE_RIGHTS_PER_HALF) {
    return void (await respond(interaction, msg.error(`Bu devrede ${POSTPONE_RIGHTS_PER_HALF} erteleme hakkını kullandın.`, "Erteleme hakkın bitti")));
  }
  await respond(interaction, buildPostponeConfirm(acting.view, acting.cap.teamId));
}

async function handlePostpone(interaction: ButtonInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const acting = await requireOpenMatch(interaction, ctx, matchId);
  if (!acting) return;
  if (!acting.view.canPostpone) return void (await interaction.editReply(msg.error("Bu maç ertelenemez.", "Ertelenemez")));
  if (rightsOf(acting.view, acting.cap.teamId).postponeUsed >= POSTPONE_RIGHTS_PER_HALF) {
    return void (await interaction.editReply(msg.error(`Bu devrede ${POSTPONE_RIGHTS_PER_HALF} erteleme hakkını kullandın.`, "Erteleme hakkın bitti")));
  }
  if (!resolvePostpone(ctx.db, matchId, acting.cap.teamId, interaction.user.id)) {
    return void (await interaction.editReply(msg.info("Bu maç az önce karara bağlandı", statusLine(loadMatchView(ctx, matchId) ?? acting.view))));
  }
  const view = loadMatchView(ctx, matchId)!;
  const me = teamOf(view, acting.cap.teamId);
  log.info("Maç ertelendi", { matchId, teamId: me.id, by: interaction.user.id, playRound: view.match.playRound });
  const warning = await postDailyMatch(ctx, interaction.guild, view, { kind: "postponed", byTeamName: me.name });
  await closeProposalMessage(interaction.guild, view);
  const done = ui.success("Maç ertelendi", `**${view.home.name} - ${view.away.name}** sıradaki haftaya kaydı; o hafta iki maçın olacak ve bu maç tekrar ertelenemez.`);
  await interaction.editReply({ embeds: [withWarnings(done, warning ? [warning] : [])] });
  await audit(ctx, interaction.guild, {
    action: "Maç ertelendi (kaptan)",
    actorId: interaction.user.id,
    lines: [`**Lig:** ${view.leagueName} · ${view.match.round}. hafta → ${view.match.playRound}. hafta`, `**Maç:** ${view.home.name} - ${view.away.name} · erteleyen: **${me.name}**`],
  });
}
