// Kupa yönetimi akışları (UCL / UEL / UKL). Kurulum (takım, format, kanal, kura, başlat) ve tur ilerletme yalnızca ana yönetici;
// sonuç girişi yetkili (yetkili rolü / Sunucuyu Yönet) ya da ana yönetici. Cevaplar kişiye özel; kayıt log kanalına (audit),
// kanal paylaşımları görsel (kupa/post.ts). customId listesi kupa/panel.ts başında.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  channelMention,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import {
  TeamInOtherCupError,
  advanceMatchday,
  cupGroups,
  findCupById,
  findCupMatchById,
  finishCup,
  getOrCreateCup,
  listCupMatches,
  listCupTeams,
  listCups,
  openKnockoutRound,
  setCupChannel,
  setCupFormat,
  setCupGroups,
  setCupMatchResult,
  setCupTeamsFromLeague,
  startCup,
  teamsInCups,
  type Cup,
  type CupMatch,
} from "../../db/cups.ts";
import { findLeagueById, getLeagueTeamIds, listLeagues, teamsInLeagues } from "../../db/leagues.ts";
import { getCurrentSeason, getSeasonById, type Season } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { findApplicationById, listApplications } from "../../db/teams.ts";
import {
  CUPS,
  CUP_KINDS,
  STAGE_LABEL,
  decidingLegTied,
  drawGroups,
  drawKnockout,
  firstKnockoutStage,
  formatSummary,
  groupFixtures,
  legsOf,
  nextRoundTies,
  nextStage,
  parsePenalties,
  parseScore,
  teamsNeeded,
  validateFormat,
  type CupKind,
} from "../../kupa/format.ts";
import {
  KUPA_FIELDS,
  KUPA_IDS,
  buildChannelModal,
  buildCupCard,
  buildCupCardButtons,
  buildCupManager,
  buildFormatModal,
  buildLeagueChooser,
  buildResultModal,
  buildResultPicker,
  buildTeamPicker,
  cupTitle,
  type CupCardState,
  type LeagueChoice,
} from "../../kupa/panel.ts";
import { postChampion, postCupResult, postMatchday, postRound, refreshLiveBracket, refreshLiveGroups } from "../../kupa/post.ts";
import { cupQualifiers, currentRound, editableMatches, groupStageDone, roundDone, teamNames, totalMatchdays } from "../../kupa/state.ts";
import { log } from "../../logger.ts";
import { audit } from "../audit.ts";
import { isMainAdmin, isStaff } from "../permissions.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { KUPA_IDS };

type Replyable = ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached"> | StringSelectMenuInteraction<"cached">;

const MAIN_ADMIN_ONLY = msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok");
const STAFF_ONLY = msg.error("Kupa işlemlerini yalnızca yetkililer yapabilir.", "Yetki yok");
const NO_SEASON = msg.error("Henüz sezon yok; önce `/basvuru ac sezon:<numara>`.", "Kupa yönetimi");
const NOT_FOUND = msg.error("Kupa bulunamadı.");

/** Yetkili (sonuç girişi, kartı görme) yapabilen işlemler; diğerleri ana yönetici. */
const STAFF_ACTIONS = new Set(["panel", "sec", "sonuc", "sonucsec", "sonucform", "yenile"]);

export const kupaHandler: ComponentHandler = {
  prefix: "kupa",
  async execute(interaction, ctx) {
    const [, action = "", arg, arg2] = interaction.customId.split(":");
    const id = arg ? Number.parseInt(arg, 10) : Number.NaN;
    const id2 = arg2 ? Number.parseInt(arg2, 10) : Number.NaN;

    const main = isMainAdmin(interaction.member, ctx.db);
    if (!main && !(STAFF_ACTIONS.has(action) && isStaff(interaction.member, getGuildSettings(ctx.db, interaction.guildId)))) {
      log.warn("Yetkisiz kupa işlemi denemesi", { customId: interaction.customId, userId: interaction.user.id });
      await interaction.reply({ ...(STAFF_ACTIONS.has(action) ? STAFF_ONLY : MAIN_ADMIN_ONLY), ...EPHEMERAL });
      return;
    }

    if (action === "panel" && interaction.isButton()) return handlePanel(interaction, ctx);
    if (action === "sec" && interaction.isStringSelectMenu()) return handleSelect(interaction, ctx, main);
    if (!Number.isInteger(id)) return invalid(interaction);
    if (action === "takim" && interaction.isButton()) return handleTeamsButton(interaction, ctx, id);
    if (action === "takimlig" && interaction.isStringSelectMenu()) return handleTeamsLeague(interaction, ctx, id);
    if (action === "takimsec" && interaction.isStringSelectMenu() && Number.isInteger(id2)) return handleTeamsSelect(interaction, ctx, id, id2);
    if (action === "format" && interaction.isButton()) return handleFormatButton(interaction, ctx, id);
    if (action === "formatform" && interaction.isModalSubmit()) return handleFormatForm(interaction, ctx, id);
    if (action === "kanal" && interaction.isButton()) return handleChannelButton(interaction, ctx, id);
    if (action === "kanalform" && interaction.isModalSubmit()) return handleChannelForm(interaction, ctx, id);
    if (action === "kura" && interaction.isButton()) return handleDraw(interaction, ctx, id);
    if (action === "baslat" && interaction.isButton()) return handleStartAsk(interaction, ctx, id);
    if (action === "baslatonay" && interaction.isButton()) return handleStart(interaction, ctx, id);
    if (action === "sonuc" && interaction.isButton()) return handleResultButton(interaction, ctx, id);
    if (action === "sonucsec" && interaction.isStringSelectMenu()) return handleResultSelect(interaction, ctx, id);
    if (action === "sonucform" && interaction.isModalSubmit()) return handleResultForm(interaction, ctx, id);
    if (action === "ilerle" && interaction.isButton()) return handleAdvanceAsk(interaction, ctx, id);
    if (action === "ilerleonay" && interaction.isButton()) return handleAdvance(interaction, ctx, id);
    if (action === "yenile" && interaction.isButton()) return handleRefresh(interaction, ctx, id);
    return invalid(interaction);
  },
};

async function invalid(interaction: Parameters<ComponentHandler["execute"]>[0]): Promise<void> {
  log.warn("Geçersiz kupa customId", { customId: interaction.customId, userId: interaction.user.id });
  await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
}

// ---------------------------------------------------------------- Yardımcılar

async function requireSeason(interaction: Replyable, ctx: AppContext): Promise<Season | null> {
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) await interaction.reply({ ...NO_SEASON, ...EPHEMERAL });
  return season;
}

async function requireCup(interaction: Replyable, ctx: AppContext, id: number): Promise<Cup | null> {
  const cup = findCupById(ctx.db, id);
  if (!cup || cup.guildId !== interaction.guildId) {
    await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL });
    return null;
  }
  return cup;
}

async function requireSetup(interaction: Replyable, ctx: AppContext, id: number): Promise<Cup | null> {
  const cup = await requireCup(interaction, ctx, id);
  if (cup && cup.status !== "setup") {
    await interaction.reply({ ...msg.error("Kupa başladı; takımlar, format ve kura artık değiştirilemez.", "Değiştirilemez"), ...EPHEMERAL });
    return null;
  }
  return cup;
}

function cardState(ctx: AppContext, cup: Cup): CupCardState {
  const teams = listCupTeams(ctx.db, cup.id).map((t) => ({
    id: t.teamId,
    name: findApplicationById(ctx.db, t.teamId)?.name ?? `#${t.teamId}`,
    groupNo: t.groupNo,
    leagueName: t.sourceLeagueId === null ? null : (findLeagueById(ctx.db, t.sourceLeagueId)?.name ?? `Lig #${t.sourceLeagueId}`),
  }));
  let matchdayProgress: CupCardState["matchdayProgress"] = null;
  if (cup.status === "group") {
    const day = listCupMatches(ctx.db, cup.id, "group").filter((m) => m.matchday === cup.currentMatchday);
    matchdayProgress = { played: day.filter((m) => m.status === "played").length, total: day.length };
  }
  const round = cup.status === "knockout" ? currentRound(ctx.db, cup) : null;
  return {
    seasonNumber: getSeasonById(ctx.db, cup.seasonId)?.number ?? 0,
    teams,
    activeLeagues: listLeagues(ctx.db, cup.seasonId).filter((l) => l.status !== "finished").map((l) => l.name),
    matchdays: totalMatchdays(cup),
    matchdayProgress,
    groupsDone: cup.status === "group" && groupStageDone(ctx.db, cup),
    round: round ? { stage: round.stage, done: round.ties.filter((t) => t.outcome.winner !== null).length, total: round.ties.length } : null,
    championName: cup.championTeamId ? (findApplicationById(ctx.db, cup.championTeamId)?.name ?? null) : null,
  };
}

function cardPayload(ctx: AppContext, cup: Cup) {
  const s = cardState(ctx, cup);
  return { embeds: [buildCupCard(cup, s)], components: buildCupCardButtons(cup, s) };
}

const label = (cup: Cup) => `${cupTitle(cup.kind)} (#${cup.id})`;

// ---------------------------------------------------------------- Liste / kart

async function handlePanel(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const season = await requireSeason(interaction, ctx);
  if (!season) return;
  const cups = listCups(ctx.db, season.id);
  const counts = new Map(cups.map((c) => [c.id, listCupTeams(ctx.db, c.id).length]));
  await interaction.reply({ ...buildCupManager(season.number, cups, counts), ...EPHEMERAL });
}

async function handleSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, main: boolean): Promise<void> {
  const kind = interaction.values[0] as CupKind;
  if (!CUP_KINDS.includes(kind)) return invalid(interaction);
  const season = await requireSeason(interaction, ctx);
  if (!season) return;
  const existing = listCups(ctx.db, season.id).find((c) => c.kind === kind);
  if (!existing && !main) {
    await interaction.reply({ ...msg.info(`${cupTitle(kind)} henüz kurulmadı`, "Kurulumu ana yönetici başlatır."), ...EPHEMERAL });
    return;
  }
  const cup = existing ?? getOrCreateCup(ctx.db, { guildId: interaction.guildId, seasonId: season.id, kind, createdBy: interaction.user.id });
  if (!existing) log.info("Kupa kurulumu başladı", { cupId: cup.id, kind, by: interaction.user.id });
  await interaction.reply({ ...cardPayload(ctx, cup), ...EPHEMERAL });
}

// ---------------------------------------------------------------- Takımlar

/** Sezonun onaylı takımları, geldikleri lige göre (0 = ligsiz). */
function teamsByLeague(ctx: AppContext, seasonId: number): Map<number, number[]> {
  const inLeague = teamsInLeagues(ctx.db, seasonId);
  const out = new Map<number, number[]>();
  for (const app of listApplications(ctx.db, seasonId, "approved")) {
    const leagueId = inLeague.get(app.id) ?? 0;
    out.set(leagueId, [...(out.get(leagueId) ?? []), app.id]);
  }
  return out;
}

async function handleTeamsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  const groups = teamsByLeague(ctx, cup.seasonId);
  const choices: LeagueChoice[] = listLeagues(ctx.db, cup.seasonId)
    .filter((l) => (groups.get(l.id)?.length ?? 0) > 0)
    .map((l) => ({ id: l.id, name: l.name, teamCount: groups.get(l.id)!.length }));
  if ((groups.get(0)?.length ?? 0) > 0) choices.push({ id: 0, name: "Ligsiz takımlar", teamCount: groups.get(0)!.length });
  if (choices.length === 0) return void (await interaction.reply({ ...msg.error("Sezonda onaylı takım yok.", "Takım seçilemez"), ...EPHEMERAL }));
  await interaction.reply({ ...buildLeagueChooser(cup, choices), ...EPHEMERAL });
}

/** Ligin seçilebilir takımları: bu kupadakiler + hiçbir kupada olmayanlar. */
function pickable(ctx: AppContext, cup: Cup, leagueId: number) {
  const ids = teamsByLeague(ctx, cup.seasonId).get(leagueId) ?? [];
  const inCups = teamsInCups(ctx.db, cup.seasonId);
  const free = ids.filter((t) => !inCups.has(t) || inCups.get(t) === cup.id);
  const taken = ids.filter((t) => inCups.has(t) && inCups.get(t) !== cup.id);
  return { free, taken, inThis: new Set(ids.filter((t) => inCups.get(t) === cup.id)) };
}

async function handleTeamsLeague(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  const leagueId = Number.parseInt(interaction.values[0] ?? "", 10);
  if (!Number.isInteger(leagueId)) return invalid(interaction);
  const league = leagueId === 0 ? null : findLeagueById(ctx.db, leagueId);
  if (leagueId !== 0 && (!league || league.seasonId !== cup.seasonId)) return void (await interaction.reply({ ...msg.error("Lig bulunamadı."), ...EPHEMERAL }));
  const { free, taken, inThis } = pickable(ctx, cup, leagueId);
  const names = teamNames(ctx.db, [...free, ...taken]);
  const otherCup = (teamId: number) => {
    const c = listCups(ctx.db, cup.seasonId).find((x) => x.id === teamsInCups(ctx.db, cup.seasonId).get(teamId));
    return c ? ` (${CUPS[c.kind].short})` : "";
  };
  await interaction.reply({
    ...buildTeamPicker(
      cup,
      leagueId,
      league?.name ?? "Ligsiz takımlar",
      free.map((t) => ({ id: t, name: names.get(t)!, selected: inThis.has(t) })),
      taken.map((t) => `${names.get(t)}${otherCup(t)}`),
    ),
    ...EPHEMERAL,
  });
}

async function handleTeamsSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, id: number, leagueId: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  const { free } = pickable(ctx, cup, leagueId);
  const allowed = new Set(free);
  const picked = interaction.values.map((v) => Number.parseInt(v, 10));
  const bad = picked.filter((t) => !allowed.has(t));
  if (bad.length > 0) {
    return void (await interaction.reply({ ...msg.error(`Bazı takımlar artık seçilemiyor (başka kupaya alınmış ya da onayı kalkmış): ${[...teamNames(ctx.db, bad).values()].join(", ")}`), ...EPHEMERAL }));
  }
  const before = new Set(listCupTeams(ctx.db, cup.id).filter((t) => (t.sourceLeagueId ?? 0) === leagueId).map((t) => t.teamId));
  try {
    if (!setCupTeamsFromLeague(ctx.db, cup.id, leagueId === 0 ? null : leagueId, picked)) {
      return void (await interaction.reply({ ...msg.error("Kupa başladı; takımlar artık değiştirilemez."), ...EPHEMERAL }));
    }
  } catch (err) {
    if (err instanceof TeamInOtherCupError) {
      return void (await interaction.reply({ ...msg.error(`**${findApplicationById(ctx.db, err.teamId)?.name ?? err.teamId}** az önce başka bir kupaya alındı; tekrar dene.`), ...EPHEMERAL }));
    }
    throw err;
  }
  const added = picked.filter((t) => !before.has(t));
  const removed = [...before].filter((t) => !picked.includes(t));
  log.info("Kupa takımları güncellendi", { cupId: cup.id, leagueId, added, removed, by: interaction.user.id });
  // Seçim mesajı kartla değişir (aynı mesaj; yeniden seçim için Takım Seç'e basılır).
  await interaction.update(cardPayload(ctx, findCupById(ctx.db, cup.id)!));
  if (added.length + removed.length > 0) {
    const names = teamNames(ctx.db, [...added, ...removed]);
    await audit(ctx, interaction.guild, {
      action: "Kupa takımları güncellendi",
      actorId: interaction.user.id,
      lines: [
        `**Kupa:** ${label(cup)} · **Lig:** ${leagueId === 0 ? "ligsiz takımlar" : (findLeagueById(ctx.db, leagueId)?.name ?? leagueId)}`,
        ...(added.length > 0 ? [`**Eklenen:** ${added.map((t) => names.get(t)).join(", ")}`] : []),
        ...(removed.length > 0 ? [`**Çıkarılan:** ${removed.map((t) => names.get(t)).join(", ")}`] : []),
        "Kura sıfırlandı.",
      ],
    });
  }
}

// ---------------------------------------------------------------- Format / kanal

async function handleFormatButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  await interaction.showModal(buildFormatModal(cup));
}

async function handleFormatForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  let legsRaw: string | undefined;
  try {
    legsRaw = interaction.fields.getStringSelectValues(KUPA_FIELDS.legs)?.[0];
  } catch {
    legsRaw = undefined;
  }
  const r = validateFormat({
    groupCount: interaction.fields.getTextInputValue(KUPA_FIELDS.groupCount),
    groupSize: interaction.fields.getTextInputValue(KUPA_FIELDS.groupSize),
    advance: interaction.fields.getTextInputValue(KUPA_FIELDS.advance),
    bestExtra: interaction.fields.getTextInputValue(KUPA_FIELDS.bestExtra) ?? "",
    legs: legsRaw === "2" ? 2 : 1,
  });
  if (!r.ok) return void (await interaction.reply({ ...msg.error(r.error, "Format kaydedilemedi"), ...EPHEMERAL }));
  if (!setCupFormat(ctx.db, cup.id, r.value)) return void (await interaction.reply({ ...msg.error("Kupa başladı; format artık değiştirilemez."), ...EPHEMERAL }));
  const updated = findCupById(ctx.db, cup.id)!;
  log.info("Kupa formatı ayarlandı", { cupId: cup.id, format: r.value, by: interaction.user.id });
  await interaction.reply({ ...cardPayload(ctx, updated), ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Kupa formatı ayarlandı",
    actorId: interaction.user.id,
    lines: [`**Kupa:** ${label(cup)}`, `**Format:** ${formatSummary(r.value)}`, "Kura sıfırlandı."],
  });
}

async function handleChannelButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  if (cup.status === "finished") return void (await interaction.reply({ ...msg.error("Kupa bitti."), ...EPHEMERAL }));
  await interaction.showModal(buildChannelModal(cup));
}

async function handleChannelForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const channel = interaction.fields.getSelectedChannels(KUPA_FIELDS.channel, false, [ChannelType.GuildText])?.first();
  if (!channel) return void (await interaction.reply({ ...msg.error("Kanal seçilmeli."), ...EPHEMERAL }));
  if (!setCupChannel(ctx.db, cup.id, channel.id)) return void (await interaction.reply({ ...msg.error("Kupa bitti; kanal değiştirilemez."), ...EPHEMERAL }));
  log.info("Kupa kanalı ayarlandı", { cupId: cup.id, channelId: channel.id, by: interaction.user.id });
  const note = cup.status === "setup" ? [] : ["Canlı tablo / ağaç yeni kanala **Görselleri Yenile** ile atılır."];
  const fresh = findCupById(ctx.db, cup.id)!;
  await interaction.reply({ embeds: [ui.success("Kupa kanalı ayarlandı", [channelMention(channel.id), ...note].join("\n")), buildCupCard(fresh, cardState(ctx, fresh))], components: buildCupCardButtons(fresh, cardState(ctx, fresh)), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Kupa kanalı ayarlandı", actorId: interaction.user.id, lines: [`**Kupa:** ${label(cup)}`, `**Kanal:** ${cup.channelId ? `${channelMention(cup.channelId)} → ` : ""}${channelMention(channel.id)}`] });
}

// ---------------------------------------------------------------- Kura / başlat

async function handleDraw(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  const f = cup.format;
  if (!f) return void (await interaction.reply({ ...msg.error("Önce **Format**ı ayarla.", "Kura çekilemedi"), ...EPHEMERAL }));
  const teamIds = listCupTeams(ctx.db, cup.id).map((t) => t.teamId);
  if (teamIds.length !== teamsNeeded(f)) {
    return void (await interaction.reply({ ...msg.error(`Format ${teamsNeeded(f)} takım istiyor (${f.groupCount} × ${f.groupSize}); kupada ${teamIds.length} takım var.`, "Kura çekilemedi"), ...EPHEMERAL }));
  }
  const groups = drawGroups(teamIds, f);
  if (!setCupGroups(ctx.db, cup.id, groups)) return void (await interaction.reply({ ...msg.error("Kupa başladı; kura değiştirilemez."), ...EPHEMERAL }));
  log.info("Kupa kurası çekildi", { cupId: cup.id, by: interaction.user.id });
  await interaction.update(cardPayload(ctx, findCupById(ctx.db, cup.id)!));
}

async function handleStartAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireSetup(interaction, ctx, id);
  if (!cup) return;
  const problem = startProblem(ctx, cup);
  if (problem) return void (await interaction.reply({ ...msg.error(problem, "Kupa başlatılamadı"), ...EPHEMERAL }));
  const s = cardState(ctx, cup);
  const embed = ui.warning(
    `${cupTitle(cup.kind)} başlatılsın mı?`,
    [
      `**${s.teams.length} takım**, ${cup.format!.groupCount} grup, **${totalMatchdays(cup)} maç günü**; ardından ${STAGE_LABEL[firstKnockoutStage(cup.format!)]}.`,
      `Grup tablosu ve 1. maç günü fikstürü ${channelMention(cup.channelId!)} kanalına atılacak.`,
      ...(s.activeLeagues.length > 0 ? [`⚠️ Devam eden lig var: ${s.activeLeagues.join(", ")}.`] : []),
      "Başladıktan sonra takımlar, format ve gruplar **değiştirilemez**.",
    ].join("\n"),
  );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KUPA_IDS.startConfirm(cup.id)).setLabel("Evet, kupayı başlat").setEmoji("▶️").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({ embeds: [embed], components: [row], ...EPHEMERAL });
}

function startProblem(ctx: AppContext, cup: Cup): string | null {
  const f = cup.format;
  if (!f) return "Önce **Format**ı ayarla.";
  if (!cup.channelId) return "Önce **Kanal**ı ayarla.";
  const teams = listCupTeams(ctx.db, cup.id);
  if (teams.length !== teamsNeeded(f)) return `Format ${teamsNeeded(f)} takım istiyor; kupada ${teams.length} takım var.`;
  if (teams.some((t) => t.groupNo === null)) return "Önce **Kura Çek**.";
  const groups = cupGroups(ctx.db, cup.id);
  if (groups.size !== f.groupCount || [...groups.values()].some((g) => g.length !== f.groupSize)) return "Gruplar formatla uyuşmuyor; kurayı yeniden çek.";
  return null;
}

async function handleStart(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const cup = findCupById(ctx.db, id);
  if (!cup || cup.guildId !== interaction.guildId) return void (await interaction.editReply(NOT_FOUND));
  if (cup.status !== "setup") return void (await interaction.editReply(msg.info("Kupa zaten başlamış")));
  const problem = startProblem(ctx, cup);
  if (problem) return void (await interaction.editReply(msg.error(problem, "Kupa başlatılamadı")));

  const fixtures = groupFixtures(cupGroups(ctx.db, cup.id), cup.format!.groupLegs);
  if (!startCup(ctx.db, cup.id, fixtures)) return void (await interaction.editReply(msg.info("Kupa zaten başlamış")));
  const started = findCupById(ctx.db, cup.id)!;
  log.info("Kupa başlatıldı", { cupId: cup.id, matches: fixtures.length, by: interaction.user.id });

  const warnings = [await refreshLiveGroups(ctx, interaction.guild, cup.id), await postMatchday(ctx, interaction.guild, started, 1, listCupMatches(ctx.db, cup.id, "group"))].filter(
    (w): w is string => w !== null,
  );
  await interaction.editReply({ embeds: [withWarnings(ui.success(`${cupTitle(cup.kind)} başladı`, `${fixtures.length} grup maçı, ${totalMatchdays(started)} maç günü. Sonuçlar kupa kartındaki **Sonuç Gir** ile girilir.`), warnings)], components: buildCupCardButtons(started, cardState(ctx, started)) });
  await audit(ctx, interaction.guild, {
    action: "Kupa başlatıldı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Kupa:** ${label(cup)} — ${listCupTeams(ctx.db, cup.id).length} takım, ${fixtures.length} grup maçı`, `**Kanal:** ${channelMention(cup.channelId!)}`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Sonuç girişi

async function handleResultButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  if (cup.status !== "group" && cup.status !== "knockout") return void (await interaction.reply({ ...msg.error("Kupa şu an oynanmıyor."), ...EPHEMERAL }));
  const matches = editableMatches(ctx.db, cup);
  const names = teamNames(ctx.db, matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  await interaction.reply({ ...buildResultPicker(cup, matches, names), ...EPHEMERAL });
}

/** Maçı eşleşmeyi bitiren ayak mı (penaltı alanı)? */
const isDecidingLeg = (m: CupMatch) => m.stage !== "group" && m.leg === legsOf(m.stage);

async function handleResultSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const m = findCupMatchById(ctx.db, Number.parseInt(interaction.values[0] ?? "", 10));
  if (!m || m.cupId !== cup.id || !editableMatches(ctx.db, cup).some((x) => x.id === m.id)) {
    return void (await interaction.reply({ ...msg.error("Bu maçın sonucu artık girilemez (tur ilerlemiş olabilir)."), ...EPHEMERAL }));
  }
  const names = teamNames(ctx.db, [m.homeTeamId, m.awayTeamId]);
  await interaction.showModal(buildResultModal(m, names.get(m.homeTeamId)!, names.get(m.awayTeamId)!, isDecidingLeg(m)));
}

async function handleResultForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const fail = (text: string) => interaction.reply({ ...msg.error(text, "Sonuç kaydedilemedi"), ...EPHEMERAL });
  const m = findCupMatchById(ctx.db, matchId);
  const cup = m ? findCupById(ctx.db, m.cupId) : null;
  if (!m || !cup || cup.guildId !== interaction.guildId) return void (await fail("Maç bulunamadı."));
  if (!editableMatches(ctx.db, cup).some((x) => x.id === m.id)) return void (await fail("Bu maçın sonucu artık girilemez (tur ilerlemiş olabilir)."));

  const home = parseScore(interaction.fields.getTextInputValue(KUPA_FIELDS.home));
  const away = parseScore(interaction.fields.getTextInputValue(KUPA_FIELDS.away));
  if (home === null || away === null) return void (await fail("Skorlar 0-99 arası sayı olmalı."));

  let pens: [number, number] | null = null;
  if (isDecidingLeg(m)) {
    const others = listCupMatches(ctx.db, cup.id, m.stage).filter((x) => x.tieNo === m.tieNo && x.id !== m.id);
    const first = [...others, m].sort((a, b) => a.leg - b.leg)[0]!.homeTeamId;
    const tied = decidingLegTied(
      first,
      others.map((l) => ({ leg: l.leg, home: l.homeTeamId, away: l.awayTeamId, homeScore: l.homeScore, awayScore: l.awayScore, penHome: null, penAway: null })),
      { home: m.homeTeamId, homeScore: home, awayScore: away },
    );
    const missingLeg = others.some((l) => l.status !== "played");
    if (tied && !missingLeg) {
      let raw = "";
      try {
        raw = interaction.fields.getTextInputValue(KUPA_FIELDS.pens) ?? "";
      } catch {
        raw = "";
      }
      pens = parsePenalties(raw);
      if (!pens) return void (await fail(m.stage === "final" ? "Maç berabere; penaltı skorunu gir (örn. 4-3, eşit olamaz)." : "Toplam skor berabere; penaltı skorunu gir (örn. 4-3, eşit olamaz)."));
    }
  }

  await interaction.deferReply(EPHEMERAL);
  if (!setCupMatchResult(ctx.db, m.id, { home, away, penHome: pens?.[0] ?? null, penAway: pens?.[1] ?? null, by: interaction.user.id })) {
    return void (await interaction.editReply(msg.error("Kupa şu an oynanmıyor; sonuç kaydedilmedi.")));
  }
  const corrected = m.status === "played";
  const saved = findCupMatchById(ctx.db, m.id)!;
  const names = teamNames(ctx.db, [m.homeTeamId, m.awayTeamId]);
  log.info(corrected ? "Kupa sonucu düzeltildi" : "Kupa sonucu girildi", { cupId: cup.id, matchId: m.id, home, away, pens, by: interaction.user.id });

  const warnings: string[] = [];
  const notes: string[] = [];
  const push = (w: string | null) => w && warnings.push(w);
  if (m.stage === "group") {
    push(await postCupResult(ctx, interaction.guild, cup, saved, null));
    // Maç günü bittiyse sıradakinin fikstürü; tüm grup bittiyse yetkiliye not.
    const all = listCupMatches(ctx.db, cup.id, "group");
    const day = all.filter((x) => x.matchday === cup.currentMatchday);
    if (day.every((x) => x.status === "played") && cup.currentMatchday < totalMatchdays(cup) && advanceMatchday(ctx.db, cup.id, cup.currentMatchday)) {
      push(await postMatchday(ctx, interaction.guild, findCupById(ctx.db, cup.id)!, cup.currentMatchday + 1, all));
      notes.push(`${cup.currentMatchday}. maç günü tamamlandı; ${cup.currentMatchday + 1}. maç gününün fikstürü kanala atıldı.`);
    }
    push(await refreshLiveGroups(ctx, interaction.guild, cup.id));
    if (groupStageDone(ctx.db, findCupById(ctx.db, cup.id)!)) notes.push("Tüm grup maçları oynandı. Kupa kartından **Eleme Kurasını Çek**.");
  } else {
    const round = currentRound(ctx.db, cup);
    const tie = round?.ties.find((t) => t.tieNo === m.tieNo) ?? null;
    push(await postCupResult(ctx, interaction.guild, cup, saved, tie));
    push(await refreshLiveBracket(ctx, interaction.guild, cup.id));
    if (round && roundDone(round)) notes.push(round.stage === "final" ? "Final oynandı. Kupa kartından **Kupayı Bitir** ile şampiyonu ilan et." : `${STAGE_LABEL[round.stage]} bitti. Kupa kartından **Sonraki Turu Başlat**.`);
  }

  const score = `${names.get(m.homeTeamId)} ${home} - ${away} ${names.get(m.awayTeamId)}${pens ? ` (pen. ${pens[0]}-${pens[1]})` : ""}`;
  const fresh = findCupById(ctx.db, cup.id)!;
  await interaction.editReply({ embeds: [withWarnings(ui.success(corrected ? "Sonuç düzeltildi" : "Sonuç girildi", [score, ...notes].join("\n")), warnings), buildCupCard(fresh, cardState(ctx, fresh))], components: buildCupCardButtons(fresh, cardState(ctx, fresh)) });
  await audit(ctx, interaction.guild, {
    action: corrected ? "Kupa sonucu düzeltildi" : "Kupa sonucu girildi",
    actorId: interaction.user.id,
    lines: [`**Kupa:** ${label(cup)} · ${m.stage === "group" ? `${m.matchday}. maç günü` : STAGE_LABEL[m.stage]}`, `**Maç:** ${score}`, ...(corrected ? [`**Önce:** ${m.homeScore}-${m.awayScore}`] : []), ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Tur ilerletme

async function handleAdvanceAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const problem = advanceProblem(ctx, cup);
  if (problem) return void (await interaction.reply({ ...msg.error(problem, "Tur ilerletilemedi"), ...EPHEMERAL }));
  let title: string;
  let body: string;
  if (cup.status === "group") {
    const q = cupQualifiers(ctx.db, cup);
    const names = teamNames(ctx.db, q.map((x) => x.teamId));
    title = "Eleme kurası çekilsin mi?";
    body = [
      `**${STAGE_LABEL[firstKnockoutStage(cup.format!)]}** kurası: grup birincileri ve en iyiler üst torbada; aynı gruptan iki takım mümkünse eşleşmez.`,
      `**Çıkanlar (${q.length}):** ${q.map((x) => names.get(x.teamId)).join(", ")}`,
      "Kura çekilince grup sonuçları kilitlenir.",
    ].join("\n");
  } else {
    const round = currentRound(ctx.db, cup)!;
    const next = nextStage(round.stage);
    const winners = round.ties.map((t) => t.outcome.winner!);
    const names = teamNames(ctx.db, winners);
    title = next ? `${STAGE_LABEL[next]} başlatılsın mı?` : "Kupa bitirilsin mi?";
    body = next
      ? [`**Tur atlayanlar:** ${winners.map((w) => names.get(w)).join(", ")}`, `Eşleşmeler ağaçtan: 1. eşleşmenin galibi 2.'ninkiyle … ${STAGE_LABEL[round.stage]} sonuçları kilitlenir.`].join("\n")
      : `🏆 Şampiyon: **${names.get(winners[0]!)}**. Şampiyon görseli kanala atılır; final sonucu kilitlenir.`;
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KUPA_IDS.advanceConfirm(cup.id)).setLabel("Evet, devam et").setEmoji("✅").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({ embeds: [ui.warning(title, body)], components: [row], ...EPHEMERAL });
}

function advanceProblem(ctx: AppContext, cup: Cup): string | null {
  if (cup.status === "group") return groupStageDone(ctx.db, cup) ? null : "Grup maçlarının hepsi oynanmadı.";
  if (cup.status === "knockout") {
    const round = currentRound(ctx.db, cup);
    if (!round || !roundDone(round)) return "Bu turun bütün eşleşmeleri bitmedi (eksik maç ya da toplamda berabere biten eşleşmede penaltı yok).";
    return null;
  }
  return "Kupa şu an oynanmıyor.";
}

async function handleAdvance(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  await interaction.deferReply(EPHEMERAL);
  const cup = findCupById(ctx.db, id);
  if (!cup || cup.guildId !== interaction.guildId) return void (await interaction.editReply(NOT_FOUND));
  const problem = advanceProblem(ctx, cup);
  if (problem) return void (await interaction.editReply(msg.error(problem, "Tur ilerletilemedi")));
  const warnings: string[] = [];
  const push = (w: string | null) => w && warnings.push(w);
  let done: string;

  if (cup.status === "group") {
    const stage = firstKnockoutStage(cup.format!);
    const ties = drawKnockout(cupQualifiers(ctx.db, cup), stage);
    if (!openKnockoutRound(ctx.db, cup.id, stage, ties, legsOf(stage), "group")) return void (await interaction.editReply(msg.info("Eleme zaten başlamış")));
    log.info("Kupa eleme kurası çekildi", { cupId: cup.id, stage, ties, by: interaction.user.id });
    const fresh = findCupById(ctx.db, cup.id)!;
    push(await refreshLiveGroups(ctx, interaction.guild, cup.id));
    push(await postRound(ctx, interaction.guild, fresh, stage, currentRound(ctx.db, fresh)!.ties));
    push(await refreshLiveBracket(ctx, interaction.guild, cup.id));
    done = `${STAGE_LABEL[stage]} kurası çekildi`;
  } else {
    const round = currentRound(ctx.db, cup)!;
    const winners = round.ties.map((t) => t.outcome.winner!);
    const next = nextStage(round.stage);
    if (next) {
      if (!openKnockoutRound(ctx.db, cup.id, next, nextRoundTies(winners), legsOf(next), "knockout")) return void (await interaction.editReply(msg.info(`${STAGE_LABEL[next]} zaten başlamış`)));
      log.info("Kupa sonraki tur açıldı", { cupId: cup.id, stage: next, by: interaction.user.id });
      const fresh = findCupById(ctx.db, cup.id)!;
      push(await postRound(ctx, interaction.guild, fresh, next, currentRound(ctx.db, fresh)!.ties));
      push(await refreshLiveBracket(ctx, interaction.guild, cup.id));
      done = `${STAGE_LABEL[next]} başladı`;
    } else {
      if (!finishCup(ctx.db, cup.id, winners[0]!)) return void (await interaction.editReply(msg.info("Kupa zaten bitmiş")));
      log.info("Kupa bitti", { cupId: cup.id, champion: winners[0], by: interaction.user.id });
      const fresh = findCupById(ctx.db, cup.id)!;
      push(await refreshLiveBracket(ctx, interaction.guild, cup.id));
      push(await postChampion(ctx, interaction.guild, fresh, winners[0]!));
      done = `${cupTitle(cup.kind)} bitti — şampiyon ${findApplicationById(ctx.db, winners[0]!)?.name ?? ""}`;
    }
  }
  const fresh = findCupById(ctx.db, cup.id)!;
  await interaction.editReply({ embeds: [withWarnings(ui.success(done), warnings), buildCupCard(fresh, cardState(ctx, fresh))], components: buildCupCardButtons(fresh, cardState(ctx, fresh)) });
  await audit(ctx, interaction.guild, { action: `Kupa: ${done}`, actorId: interaction.user.id, kind: "success", lines: [`**Kupa:** ${label(cup)}`, ...warnings.map((w) => `⚠️ ${w}`)] });
}

// ---------------------------------------------------------------- Görselleri yenile

async function handleRefresh(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  await interaction.deferReply(EPHEMERAL);
  const warnings = [await refreshLiveGroups(ctx, interaction.guild, cup.id), await refreshLiveBracket(ctx, interaction.guild, cup.id)].filter((w): w is string => w !== null);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Görseller yenilendi", "Canlı grup tablosu ve (eleme başladıysa) eleme ağacı güncellendi."), warnings)] });
}
