// Kupa yönetimi akışları (UCL / UEL / UKL). Kurulum (takım, format, kanallar, kura, başlat), tur ilerletme ve "şimdi at" yalnızca
// ana yönetici; penaltı girişi ve kartı görme yetkili (yetkili rolü / Sunucuyu Yönet) ya da ana yönetici. Maç sonuçlarını
// kaptanlar ligdeki gibi bildirir, yetkili onay kanalında onaylar (mac.ts); kupa maçları her gün 02:00 döngüsüyle paylaşılır
// (lig/scheduler.ts). Cevaplar kişiye özel; kayıt log kanalına (audit), kanal paylaşımları görsel (kupa/post.ts).
// customId listesi kupa/panel.ts başında.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  TimestampStyles,
  channelMention,
  time,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import {
  TeamInOtherCupError,
  cupGroups,
  cupLeague,
  findCupById,
  findCupMatchById,
  finishCup,
  getOrCreateCup,
  listCupMatches,
  listCupTeams,
  listCups,
  isDecided,
  openKnockoutRound,
  setCupFormat,
  setCupGroups,
  setCupPenalties,
  setCupTeamsFromLeague,
  startCup,
  teamsInCups,
  type Cup,
} from "../../db/cups.ts";
import { findLeagueById, listLeagues, postNow, setLeagueChannels, teamsInLeagues, type LeagueChannelKey } from "../../db/leagues.ts";
import { getCurrentSeason, getSeasonById, type Season } from "../../db/seasons.ts";
import { getGuildSettings } from "../../db/settings.ts";
import { findApplicationById, listApplications } from "../../db/teams.ts";
import {
  CUPS,
  CUP_KINDS,
  STAGE_LABEL,
  drawGroups,
  drawKnockout,
  firstKnockoutStage,
  formatSummary,
  groupFixtures,
  legsOf,
  nextRoundTies,
  nextStage,
  parsePenalties,
  teamsNeeded,
  validateFormat,
  type CupKind,
} from "../../kupa/format.ts";
import {
  CUP_CHANNEL_GROUPS,
  KUPA_FIELDS,
  KUPA_IDS,
  buildCupCard,
  buildCupCardButtons,
  buildCupChannelsModal,
  buildCupManager,
  buildFormatModal,
  buildLeagueChooser,
  buildPenaltyModal,
  buildPenaltyPicker,
  buildTeamPicker,
  cupTitle,
  isCupChannelGroup,
  missingCupChannels,
  penaltyLabel,
  type CupCardState,
  type CupChannelGroup,
  type LeagueChoice,
} from "../../kupa/panel.ts";
import { postChampion, refreshLiveBracket, refreshLiveGroups } from "../../kupa/post.ts";
import { cupQualifiers, currentRound, groupStageDone, penaltyMatches, roundDone, teamNames, totalMatchdays } from "../../kupa/state.ts";
import { nextPostAt } from "../../lig/schedule.ts";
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

/** Yetkili (penaltı girişi, kartı görme) yapabilen işlemler; diğerleri ana yönetici. */
const STAFF_ACTIONS = new Set(["panel", "sec", "penalti", "penaltisec", "penaltiform", "yenile"]);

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
    if (action === "kanal" && interaction.isButton() && isCupChannelGroup(arg2)) return handleChannelsButton(interaction, ctx, id, arg2);
    if (action === "kanalform" && interaction.isModalSubmit() && isCupChannelGroup(arg2)) return handleChannelsForm(interaction, ctx, id, arg2);
    if (action === "kura" && interaction.isButton()) return handleDraw(interaction, ctx, id);
    if (action === "baslat" && interaction.isButton()) return handleStartAsk(interaction, ctx, id);
    if (action === "baslatonay" && interaction.isButton()) return handleStart(interaction, ctx, id);
    if (action === "penalti" && interaction.isButton()) return handlePenaltyButton(interaction, ctx, id);
    if (action === "penaltisec" && interaction.isStringSelectMenu()) return handlePenaltySelect(interaction, ctx, id);
    if (action === "penaltiform" && interaction.isModalSubmit()) return handlePenaltyForm(interaction, ctx, id);
    if (action === "ilerle" && interaction.isButton()) return handleAdvanceAsk(interaction, ctx, id);
    if (action === "ilerleonay" && interaction.isButton()) return handleAdvance(interaction, ctx, id);
    if (action === "simdi" && interaction.isButton()) return handlePostNowAsk(interaction, ctx, id);
    if (action === "simdionay" && interaction.isButton()) return handlePostNow(interaction, ctx, id);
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
  const league = cupLeague(ctx.db, cup);
  const teams = listCupTeams(ctx.db, cup.id).map((t) => ({
    id: t.teamId,
    name: findApplicationById(ctx.db, t.teamId)?.name ?? `#${t.teamId}`,
    groupNo: t.groupNo,
    leagueName: t.sourceLeagueId === null ? null : (findLeagueById(ctx.db, t.sourceLeagueId)?.name ?? `Lig #${t.sourceLeagueId}`),
  }));
  let dayProgress: CupCardState["dayProgress"] = null;
  if (league.lastPostedRound > 0 && (cup.status === "group" || cup.status === "knockout")) {
    const day = listCupMatches(ctx.db, cup.id).filter((m) => m.playRound === league.lastPostedRound);
    if (day.length > 0) dayProgress = { decided: day.filter(isDecided).length, total: day.length };
  }
  const round = cup.status === "knockout" ? currentRound(ctx.db, cup) : null;
  return {
    seasonNumber: getSeasonById(ctx.db, cup.seasonId)?.number ?? 0,
    league,
    teams,
    activeLeagues: listLeagues(ctx.db, cup.seasonId).filter((l) => l.status !== "finished").map((l) => l.name),
    matchdays: totalMatchdays(cup),
    dayProgress,
    groupsDone: cup.status === "group" && groupStageDone(ctx.db, cup),
    round: round ? { stage: round.stage, done: round.ties.filter((t) => t.outcome.winner !== null).length, total: round.ties.length } : null,
    penaltiesNeeded: penaltyMatches(ctx.db, cup).filter((m) => m.penHome === null || m.penAway === null).length,
    championName: cup.championTeamId ? (findApplicationById(ctx.db, cup.championTeamId)?.name ?? null) : null,
  };
}

function cardPayload(ctx: AppContext, cup: Cup) {
  const s = cardState(ctx, cup);
  return { embeds: [buildCupCard(cup, s)], components: buildCupCardButtons(cup, s) };
}

const label = (cup: Cup) => `${cupTitle(cup.kind)} (#${cup.id})`;
const when = (iso: string | null) => (iso ? time(new Date(iso), TimestampStyles.LongDateTime) : "—");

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

// ---------------------------------------------------------------- Format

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

// ---------------------------------------------------------------- Kanallar (her kupanın kendi kanalları)

async function handleChannelsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number, group: CupChannelGroup): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  if (cup.status === "finished") return void (await interaction.reply({ ...msg.error("Kupa bitti; kanalları değiştirilemez."), ...EPHEMERAL }));
  await interaction.showModal(buildCupChannelsModal(cup, cupLeague(ctx.db, cup), group));
}

async function handleChannelsForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, id: number, group: CupChannelGroup): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const league = cupLeague(ctx.db, cup);
  const me = interaction.guild.members.me;
  const patch: Partial<Record<LeagueChannelKey, string>> = {};
  const lines: string[] = [];
  const changed: string[] = [];
  const warnings: string[] = [];
  for (const s of CUP_CHANNEL_GROUPS[group].settings) {
    const channel = interaction.fields.getSelectedChannels(s.key, false, [ChannelType.GuildText])?.first();
    if (!channel) continue; // isteğe bağlı alan boş bırakıldı → mevcut değer kalır
    if (channel.id !== league[s.key]) {
      patch[s.key] = channel.id;
      changed.push(`**${s.label}:** ${channelMention(channel.id)}`);
    }
    lines.push(`**${s.label}:** ${channelMention(channel.id)}`);
    const missing = me ? s.needs.filter((p) => !channel.permissionsFor(me).has(p)) : [];
    if (missing.length > 0) warnings.push(`${s.label} (${channelMention(channel.id)}): botun görme/yazma/dosya/konu izni eksik görünüyor; kanal izinlerini kontrol edin.`);
  }
  if (changed.length === 0) return void (await interaction.reply({ ...msg.info("Değişiklik yok", lines.join("\n") || "Kanal seçilmedi."), ...EPHEMERAL }));
  if (!setLeagueChannels(ctx.db, league.id, patch)) return void (await interaction.reply({ ...msg.error("Kupa kanalları kaydedilemedi (kupa bitmiş olabilir)."), ...EPHEMERAL }));
  log.info("Kupa kanalları ayarlandı", { cupId: cup.id, group, changed: changed.length, by: interaction.user.id });
  if (cup.status !== "setup" && patch.standingsChannelId) warnings.push("Canlı grup tablosu / eleme ağacı yeni kanala **Görselleri Yenile** ile atılır.");
  const fresh = findCupById(ctx.db, cup.id)!;
  const s = cardState(ctx, fresh);
  await interaction.reply({ embeds: [withWarnings(ui.success(`${cupTitle(cup.kind)} — kanallar ayarlandı`, lines.join("\n")), warnings), buildCupCard(fresh, s)], components: buildCupCardButtons(fresh, s), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Kupa kanalları ayarlandı", actorId: interaction.user.id, lines: [`**Kupa:** ${label(cup)}`, ...changed, ...warnings.map((w) => `⚠️ ${w}`)] });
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
      `**${s.teams.length} takım**, ${cup.format!.groupCount} grup, **${totalMatchdays(cup)} maç günü** (1 maç günü = 1 gün); ardından ${STAGE_LABEL[firstKnockoutStage(cup.format!)]}.`,
      `Grup tablosu şimdi ${channelMention(s.league.standingsChannelId)} kanalına atılır; 1. maç günü ${when(nextPostAt(new Date()).toISOString())} ${channelMention(s.league.fixtureChannelId)} kanalına düşer, saat ayarlama açılır.`,
      "Sonuçları kaptanlar ligdeki gibi bildirir, yetkili onay kanalında onaylar.",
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
  const missing = missingCupChannels(cupLeague(ctx.db, cup));
  if (missing.length > 0) return `Kupanın kanalları eksik: ${missing.join(", ")}. Önce kupa kartındaki kanal butonlarıyla ayarla.`;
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
  const firstPostAt = nextPostAt(new Date());
  if (!startCup(ctx.db, cup.id, fixtures, listCupTeams(ctx.db, cup.id).length, firstPostAt)) return void (await interaction.editReply(msg.info("Kupa zaten başlamış")));
  const started = findCupById(ctx.db, cup.id)!;
  log.info("Kupa başlatıldı", { cupId: cup.id, matches: fixtures.length, nextPostAt: firstPostAt.toISOString(), by: interaction.user.id });

  const warnings = [await refreshLiveGroups(ctx, interaction.guild, cup.id)].filter((w): w is string => w !== null);
  const s = cardState(ctx, started);
  await interaction.editReply({
    embeds: [
      withWarnings(
        ui.success(
          `${cupTitle(cup.kind)} başladı`,
          `${fixtures.length} grup maçı, ${totalMatchdays(started)} maç günü. 1. maç günü ${when(firstPostAt.toISOString())} fikstür kanalına atılır (hemen başlatmak için **Sıradaki Günü Şimdi At**).`,
        ),
        warnings,
      ),
      buildCupCard(started, s),
    ],
    components: buildCupCardButtons(started, s),
  });
  await audit(ctx, interaction.guild, {
    action: "Kupa başlatıldı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [`**Kupa:** ${label(cup)} — ${listCupTeams(ctx.db, cup.id).length} takım, ${fixtures.length} grup maçı`, `**1. maç günü:** ${when(firstPostAt.toISOString())}`, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Penaltı (yetkili)

function penaltyOptions(ctx: AppContext, cup: Cup) {
  const round = currentRound(ctx.db, cup);
  return penaltyMatches(ctx.db, cup).map((m) => {
    const tie = round?.ties.find((t) => t.tieNo === m.tieNo);
    const names = teamNames(ctx.db, [m.homeTeamId, m.awayTeamId]);
    const agg = tie ? (legsOf(tie.stage) === 2 ? `toplam ${tie.outcome.aggFirst}-${tie.outcome.aggSecond}` : `${m.homeScore}-${m.awayScore}`) : "";
    return { match: m, label: penaltyLabel(m, names, agg) };
  });
}

async function handlePenaltyButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  if (cup.status !== "knockout") return void (await interaction.reply({ ...msg.error("Penaltı yalnızca eleme turlarında girilir."), ...EPHEMERAL }));
  await interaction.reply({ ...buildPenaltyPicker(cup, penaltyOptions(ctx, cup)), ...EPHEMERAL });
}

async function handlePenaltySelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const matchId = Number.parseInt(interaction.values[0] ?? "", 10);
  const m = penaltyMatches(ctx.db, cup).find((x) => x.id === matchId);
  if (!m) return void (await interaction.reply({ ...msg.error("Bu maç için artık penaltı girilemez (sonuç değişmiş ya da tur ilerlemiş olabilir)."), ...EPHEMERAL }));
  const names = teamNames(ctx.db, [m.homeTeamId, m.awayTeamId]);
  await interaction.showModal(buildPenaltyModal(m, names.get(m.homeTeamId)!, names.get(m.awayTeamId)!));
}

async function handlePenaltyForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, matchId: number): Promise<void> {
  const fail = (text: string) => interaction.reply({ ...msg.error(text, "Penaltı kaydedilemedi"), ...EPHEMERAL });
  const m = findCupMatchById(ctx.db, matchId);
  const cup = m ? findCupById(ctx.db, m.cupId) : null;
  if (!m || !cup || cup.guildId !== interaction.guildId) return void (await fail("Maç bulunamadı."));
  if (!penaltyMatches(ctx.db, cup).some((x) => x.id === m.id)) return void (await fail("Bu maç için artık penaltı girilemez (sonuç değişmiş ya da tur ilerlemiş olabilir)."));
  const raw = (interaction.fields.getTextInputValue(KUPA_FIELDS.pens) ?? "").trim();
  const pens = raw === "" ? null : parsePenalties(raw);
  if (raw !== "" && !pens) return void (await fail("Penaltı skoru örn. 4-3 biçiminde olmalı ve eşit olamaz."));
  await interaction.deferReply(EPHEMERAL);
  if (!setCupPenalties(ctx.db, m.id, pens)) return void (await interaction.editReply(msg.error("Kupa eleme turunda değil; penaltı kaydedilmedi.")));
  const names = teamNames(ctx.db, [m.homeTeamId, m.awayTeamId]);
  const text = `${names.get(m.homeTeamId)} - ${names.get(m.awayTeamId)} · ${pens ? `penaltılar ${pens[0]}-${pens[1]}` : "penaltı silindi"}`;
  log.info("Kupa penaltısı girildi", { cupId: cup.id, matchId: m.id, pens, by: interaction.user.id });
  const warnings = [await refreshLiveBracket(ctx, interaction.guild, cup.id)].filter((w): w is string => w !== null);
  const fresh = findCupById(ctx.db, cup.id)!;
  const round = currentRound(ctx.db, fresh);
  const note = round && roundDone(round) ? (round.stage === "final" ? "\nFinal bitti → **Kupayı Bitir**." : `\n${STAGE_LABEL[round.stage]} bitti → **Sonraki Turu Başlat**.`) : "";
  const s = cardState(ctx, fresh);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Penaltı kaydedildi", text + note), warnings), buildCupCard(fresh, s)], components: buildCupCardButtons(fresh, s) });
  await audit(ctx, interaction.guild, { action: "Kupa penaltısı girildi", actorId: interaction.user.id, lines: [`**Kupa:** ${label(cup)}`, `**Maç:** ${text}`] });
}

// ---------------------------------------------------------------- Tur ilerletme

async function handleAdvanceAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const problem = advanceProblem(ctx, cup);
  if (problem) return void (await interaction.reply({ ...msg.error(problem, "Tur ilerletilemedi"), ...EPHEMERAL }));
  let title: string;
  let body: string;
  const day = when(cupLeague(ctx.db, cup).nextPostAt ?? nextPostAt(new Date()).toISOString());
  if (cup.status === "group") {
    const q = cupQualifiers(ctx.db, cup);
    const names = teamNames(ctx.db, q.map((x) => x.teamId));
    title = "Eleme kurası çekilsin mi?";
    body = [
      `**${STAGE_LABEL[firstKnockoutStage(cup.format!)]}** kurası: grup birincileri ve en iyiler üst torbada; aynı gruptan iki takım mümkünse eşleşmez.`,
      `**Çıkanlar (${q.length}):** ${q.map((x) => names.get(x.teamId)).join(", ")}`,
      `1. maçlar ${day} fikstür kanalına düşer, rövanşlar ertesi gün. Kura çekilince grup sonuçları kilitlenir.`,
    ].join("\n");
  } else {
    const round = currentRound(ctx.db, cup)!;
    const next = nextStage(round.stage);
    const winners = round.ties.map((t) => t.outcome.winner!);
    const names = teamNames(ctx.db, winners);
    title = next ? `${STAGE_LABEL[next]} başlatılsın mı?` : "Kupa bitirilsin mi?";
    body = next
      ? [`**Tur atlayanlar:** ${winners.map((w) => names.get(w)).join(", ")}`, `Eşleşmeler ağaçtan: 1. eşleşmenin galibi 2.'ninkiyle … İlk maçlar ${day} fikstür kanalına düşer.`].join("\n")
      : `🏆 Şampiyon: **${names.get(winners[0]!)}**. Şampiyon görseli duyuru kanalına (yoksa tablo kanalına) atılır; kupa kapanır.`;
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KUPA_IDS.advanceConfirm(cup.id)).setLabel("Evet, devam et").setEmoji("✅").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({ embeds: [ui.warning(title, body)], components: [row], ...EPHEMERAL });
}

function advanceProblem(ctx: AppContext, cup: Cup): string | null {
  if (cup.status === "group") return groupStageDone(ctx.db, cup) ? null : "Grup maçlarının hepsi sonuçlanmadı (onay bekleyen bildirimler de sayılmaz).";
  if (cup.status === "knockout") {
    const round = currentRound(ctx.db, cup);
    if (!round || !roundDone(round)) return "Bu turun bütün eşleşmeleri bitmedi (onaylanmamış maç ya da toplamda berabere biten eşleşmede penaltı yok → **Penaltı Gir**).";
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
    if (!openKnockoutRound(ctx.db, cup.id, stage, ties, legsOf(stage), "group", nextPostAt(new Date()))) return void (await interaction.editReply(msg.info("Eleme zaten başlamış")));
    log.info("Kupa eleme kurası çekildi", { cupId: cup.id, stage, ties, by: interaction.user.id });
    push(await refreshLiveGroups(ctx, interaction.guild, cup.id));
    push(await refreshLiveBracket(ctx, interaction.guild, cup.id));
    done = `${STAGE_LABEL[stage]} kurası çekildi`;
  } else {
    const round = currentRound(ctx.db, cup)!;
    const winners = round.ties.map((t) => t.outcome.winner!);
    const next = nextStage(round.stage);
    if (next) {
      if (!openKnockoutRound(ctx.db, cup.id, next, nextRoundTies(winners), legsOf(next), "knockout", nextPostAt(new Date()))) return void (await interaction.editReply(msg.info(`${STAGE_LABEL[next]} zaten başlamış`)));
      log.info("Kupa sonraki tur açıldı", { cupId: cup.id, stage: next, by: interaction.user.id });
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
  const s = cardState(ctx, fresh);
  const nextDay = fresh.status === "finished" ? "" : `\nSıradaki gün: ${when(s.league.nextPostAt)} (hemen başlatmak için **Sıradaki Günü Şimdi At**).`;
  await interaction.editReply({ embeds: [withWarnings(ui.success(done, nextDay.trim() || undefined), warnings), buildCupCard(fresh, s)], components: buildCupCardButtons(fresh, s) });
  await audit(ctx, interaction.guild, { action: `Kupa: ${done}`, actorId: interaction.user.id, kind: "success", lines: [`**Kupa:** ${label(cup)}`, ...warnings.map((w) => `⚠️ ${w}`)] });
}

// ---------------------------------------------------------------- Sıradaki günü şimdi at (ana yönetici)

async function handlePostNowAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  const league = cupLeague(ctx.db, cup);
  if (league.status !== "active" || !league.nextPostAt) return void (await interaction.reply({ ...msg.info("Atılacak gün yok", "Grup aşaması ya da tur bittiyse önce sıradaki turu aç."), ...EPHEMERAL }));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KUPA_IDS.postNowConfirm(cup.id)).setLabel("Evet, şimdi at").setEmoji("⏩").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({
    ...msg.warning(
      "Sıradaki gün şimdi atılsın mı?",
      `Bu, ${league.lastPostedRound > 0 ? "**bugünün kupa maçlarını kapatır** (bildirilmemiş maçlar 0-0, açık saat ayarlamaları karara bağlanır) ve " : ""}sıradaki günü 1 dakika içinde paylaşır. Günlük kadans bugünkü saate göre devam eder.`,
    ),
    components: [row],
    ...EPHEMERAL,
  });
}

async function handlePostNow(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  await interaction.deferUpdate();
  if (!postNow(ctx.db, cup.leagueId)) return void (await interaction.followUp({ ...msg.error("Paylaşım tetiklenemedi (kupa bitmiş ya da atılacak gün yok)."), ...EPHEMERAL }));
  log.info("Kupa sıradaki günü elle tetiklendi", { cupId: cup.id, by: interaction.user.id });
  await interaction.followUp({ ...msg.success("Sıradaki gün tetiklendi", "Sıradaki kupa günü 1 dakika içinde paylaşılır."), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Kupa sıradaki günü elle tetiklendi", actorId: interaction.user.id, lines: [`**Kupa:** ${label(cup)}`] });
}

// ---------------------------------------------------------------- Görselleri yenile

async function handleRefresh(interaction: ButtonInteraction<"cached">, ctx: AppContext, id: number): Promise<void> {
  const cup = await requireCup(interaction, ctx, id);
  if (!cup) return;
  await interaction.deferReply(EPHEMERAL);
  const warnings = [await refreshLiveGroups(ctx, interaction.guild, cup.id), await refreshLiveBracket(ctx, interaction.guild, cup.id)].filter((w): w is string => w !== null);
  await interaction.editReply({ embeds: [withWarnings(ui.success("Görseller yenilendi", "Canlı grup tablosu ve (eleme başladıysa) eleme ağacı güncellendi."), warnings)] });
}
