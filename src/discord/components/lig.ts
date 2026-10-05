// Lig yönetimi akışları (yalnızca ana yönetici): liste → oluştur / seç → düzenle / başlat.
// Bütün cevaplar kişiye özel; asıl kayıt log kanalına düşer (audit).
// customId'ler: lig:panel | lig:olustur | lig:olusturform | lig:sec | lig:duzenle:<id> | lig:duzenleform:<id>
//               lig:baslat:<id> (onay sorusu) | lig:baslatonay:<id> (fikstür üret, kanallara gönder)
//               lig:kapat:<id> | lig:kapatsec:<id> | lig:kapatonay:<id>:<takım> | lig:gecir:<id> | lig:gecirform:<id>
//               lig:telafi:<id> | lig:telafionay:<id> (telafi günü) | lig:sureler:<id> | lig:simdiat:<id> | lig:simdiatonay:<id> | lig:krallik:<id> (yetkili araçları)
//               lig:bitir:<id> | lig:bitironay:<id> (ligi kapat ve arşivle)
//               lig:kanal:<id> | lig:kanalgrup:<id>:<grup> | lig:kanalform:<id>:<grup> (lige özel kanallar)
//               lig:transferac:<id> | lig:transferkapat:<id> (transfer dönemi)

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  channelMention,
  type ButtonInteraction,
  type Guild,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import {
  LeagueNameTakenError,
  SlotReplaceError,
  TeamAlreadyInLeagueError,
  addMakeupDay,
  closeLeagueTeam,
  postNow,
  createLeague,
  findLeagueById,
  getLeagueTeamIds,
  listLeagueSlots,
  listLeagues,
  replaceLeagueTeam,
  startLeague,
  teamsInLeagues,
  updateLeague,
  setLeagueChannels,
  type League,
  type LeagueChannelKey,
  type LeagueInput,
} from "../../db/leagues.ts";
import { isLeagueChannelGroup, leagueChannelsOf, missingLeagueChannels, type LeagueChannelGroup } from "../../lig/channels.ts";
import { closeTransferWindow, openTransferWindow } from "../../transfer/flow.ts";
import { listMatches } from "../../db/matches.ts";
import { getCurrentSeason, type Season } from "../../db/seasons.ts";
import { findApplicationById, getRoster, listApplications } from "../../db/teams.ts";
import {
  LIG_FIELDS,
  LIG_IDS,
  buildCloseConfirm,
  buildCloseTeamSelect,
  buildLeagueCard,
  buildLeagueCardButtons,
  buildLeagueChannelChooser,
  buildLeagueChannelsModal,
  buildLeagueManager,
  buildLeagueModal,
  buildReplaceModal,
  type LeagueTeamView,
  type TeamOption,
} from "../../lig/panel.ts";
import { generateDoubleRoundRobin, totalRounds } from "../../lig/fixture.ts";
import { postStandings } from "../../lig/post.ts";
import { startedLine } from "../../lig/render.ts";
import { nextPostAt } from "../../lig/schedule.ts";
import { FORFEIT_SCORE, validateLeagueName, validateTeamCount, validateTeamSelection } from "../../lig/validation.ts";
import { log } from "../../logger.ts";
import { teamNameKey } from "../../takim/validation.ts";
import { audit } from "../audit.ts";
import { isMainAdmin } from "../permissions.ts";
import { refreshLiveStandings } from "../../lig/live.ts";
import { postKings } from "../../istatistik/post.ts";
import { openSchedulingFor } from "../../db/scheduling.ts";
import { listMatchesPlayedIn } from "../../db/matches.ts";
import { postScheduleStart, settleOpenForRound } from "../../saat/flow.ts";
import { openMatchThreads } from "../../saat/thread.ts";
import { scheduleDeadline } from "../../saat/time.ts";
import { archiveLeague, closeBlockers, postSeasonSummary } from "../../lig/archive.ts";
import { postAnnouncement, seasonTeamsPayload, teamReplacedPayload, type AnnouncedTeam } from "../../lig/announce.ts";
import { maxRound } from "../../db/matches.ts";
import { getSeasonById } from "../../db/seasons.ts";
import { setCaptainBan } from "../../db/players.ts";
import { findReportByMatch } from "../../db/reports.ts";
import { postResultMessage } from "../../mac/post.ts";
import type { AppContext, ComponentHandler } from "../types.ts";
import { EPHEMERAL, msg, ui, withWarnings } from "../ui.ts";

export { LIG_IDS };

type Replyable = ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached"> | StringSelectMenuInteraction<"cached">;

const MAIN_ADMIN_ONLY = msg.error("Bu işlemi yalnızca ana yönetici yapabilir.", "Yetki yok");
const NO_SEASON = msg.error("Henüz sezon yok; önce `/basvuru ac sezon:<numara>`.", "Lig yönetimi");
const NOT_FOUND = msg.error("Lig bulunamadı.");
const LEAGUE_FAILED = "Lig kaydedilemedi";

export const ligHandler: ComponentHandler = {
  prefix: "lig",
  async execute(interaction, ctx) {
    const [, action, arg, arg2] = interaction.customId.split(":");
    const leagueId = arg ? Number.parseInt(arg, 10) : Number.NaN;
    const teamArg = arg2 ? Number.parseInt(arg2, 10) : Number.NaN;

    if (!isMainAdmin(interaction.member, ctx.db)) {
      log.warn("Yetkisiz lig yönetimi denemesi", { customId: interaction.customId, userId: interaction.user.id });
      await interaction.reply({ ...MAIN_ADMIN_ONLY, ...EPHEMERAL });
      return;
    }

    if (action === "panel" && interaction.isButton()) return handlePanel(interaction, ctx);
    if (action === "olustur" && interaction.isButton()) return handleCreateButton(interaction, ctx);
    if (action === "olusturform" && interaction.isModalSubmit()) return handleForm(interaction, ctx, null);
    if (action === "sec" && interaction.isStringSelectMenu()) return handleSelect(interaction, ctx);
    if (action === "duzenle" && interaction.isButton() && Number.isInteger(leagueId)) return handleEditButton(interaction, ctx, leagueId);
    if (action === "duzenleform" && interaction.isModalSubmit() && Number.isInteger(leagueId)) {
      return handleForm(interaction, ctx, leagueId);
    }
    if (action === "baslat" && interaction.isButton() && Number.isInteger(leagueId)) return handleStartAsk(interaction, ctx, leagueId);
    if (action === "baslatonay" && interaction.isButton() && Number.isInteger(leagueId)) return handleStart(interaction, ctx, leagueId);
    if (action === "kapat" && interaction.isButton() && Number.isInteger(leagueId)) return handleCloseButton(interaction, ctx, leagueId);
    if (action === "kapatsec" && interaction.isStringSelectMenu() && Number.isInteger(leagueId)) return handleCloseSelect(interaction, ctx, leagueId);
    if (action === "kapatonay" && interaction.isButton() && Number.isInteger(leagueId) && Number.isInteger(teamArg)) {
      return handleCloseConfirm(interaction, ctx, leagueId, teamArg);
    }
    if (action === "gecir" && interaction.isButton() && Number.isInteger(leagueId)) return handleReplaceButton(interaction, ctx, leagueId);
    if (action === "gecirform" && interaction.isModalSubmit() && Number.isInteger(leagueId)) return handleReplaceForm(interaction, ctx, leagueId);
    if (action === "telafi" && interaction.isButton() && Number.isInteger(leagueId)) return handleMakeupAsk(interaction, ctx, leagueId);
    if (action === "telafionay" && interaction.isButton() && Number.isInteger(leagueId)) return handleMakeup(interaction, ctx, leagueId);
    if (action === "sureler" && interaction.isButton() && Number.isInteger(leagueId)) return handleSettleNow(interaction, ctx, leagueId);
    if (action === "simdiat" && interaction.isButton() && Number.isInteger(leagueId)) return handlePostNowAsk(interaction, ctx, leagueId);
    if (action === "simdiatonay" && interaction.isButton() && Number.isInteger(leagueId)) return handlePostNow(interaction, ctx, leagueId);
    if (action === "krallik" && interaction.isButton() && Number.isInteger(leagueId)) return handleKingsNow(interaction, ctx, leagueId);
    if (action === "bitir" && interaction.isButton() && Number.isInteger(leagueId)) return handleFinishAsk(interaction, ctx, leagueId);
    if (action === "bitironay" && interaction.isButton() && Number.isInteger(leagueId)) return handleFinish(interaction, ctx, leagueId);
    if (action === "kanal" && interaction.isButton() && Number.isInteger(leagueId)) return handleChannelsButton(interaction, ctx, leagueId);
    if (action === "kanalgrup" && interaction.isButton() && Number.isInteger(leagueId) && isLeagueChannelGroup(arg2)) return handleChannelsGroup(interaction, ctx, leagueId, arg2);
    if (action === "kanalform" && interaction.isModalSubmit() && Number.isInteger(leagueId) && isLeagueChannelGroup(arg2)) return handleChannelsForm(interaction, ctx, leagueId, arg2);
    if (action === "transferac" && interaction.isButton() && Number.isInteger(leagueId)) return handleTransferWindow(interaction, ctx, leagueId, true);
    if (action === "transferkapat" && interaction.isButton() && Number.isInteger(leagueId)) return handleTransferWindow(interaction, ctx, leagueId, false);
    if (action === "yoksay" && interaction.isButton() && Number.isInteger(leagueId) && Number.isInteger(teamArg)) {
      // Hükmen birikimi kartı: butonlar kalkar, kim yok saydı yazılır.
      await interaction.update({ components: [] });
      await interaction.followUp({ ...msg.info("Kart kapatıldı", "Takım açık kalıyor; gerekirse lig kartından Takım Kapat ile kapatabilirsiniz."), ...EPHEMERAL });
      log.info("Hükmen birikimi kartı yok sayıldı", { leagueId, teamId: teamArg, by: interaction.user.id });
      return;
    }

    log.warn("Geçersiz lig customId", { customId: interaction.customId, userId: interaction.user.id });
    await interaction.reply({ ...msg.error("Bu buton geçerli değil."), ...EPHEMERAL });
  },
};

// ---------------------------------------------------------------- Yardımcılar

async function requireSeason(interaction: Replyable, ctx: AppContext): Promise<Season | null> {
  const season = getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) await interaction.reply({ ...NO_SEASON, ...EPHEMERAL });
  return season;
}

/** Lige alınabilecek takımlar: sezonun onaylı takımları; başka ligde olanlar hariç (kendi ligi dahil). */
function eligibleTeams(ctx: AppContext, seasonId: number, ownLeagueId: number | null): TeamOption[] {
  const taken = teamsInLeagues(ctx.db, seasonId);
  return listApplications(ctx.db, seasonId, "approved")
    .filter((a) => !taken.has(a.id) || taken.get(a.id) === ownLeagueId)
    .map((a) => ({
      id: a.id,
      name: a.name,
      rosterNames: getRoster(ctx.db, a.id).map((m) => `${m.role === "player" ? "" : `${m.role.toUpperCase()} `}${m.gameName}`),
    }));
}

export function leagueTeamViews(ctx: AppContext, leagueId: number): LeagueTeamView[] {
  const teamName = (id: number | null) => (id === null ? null : (findApplicationById(ctx.db, id)?.name ?? `#${id}`));
  const views: LeagueTeamView[] = [];
  for (const slot of listLeagueSlots(ctx.db, leagueId)) {
    const app = findApplicationById(ctx.db, slot.teamId);
    if (!app) continue;
    views.push({
      id: app.id,
      name: app.name,
      roleId: app.roleId,
      roster: getRoster(ctx.db, app.id),
      slotStatus: slot.status,
      replacesName: teamName(slot.replaces),
      replacedByName: teamName(slot.replacedBy),
    });
  }
  return views;
}

function announcedTeam(v: LeagueTeamView): AnnouncedTeam {
  return { name: v.name, roleId: v.roleId, captainIds: v.roster.filter((m) => m.role !== "player").map((m) => m.discordUserId) };
}

function leagueCardPayload(ctx: AppContext, league: League) {
  const views = leagueTeamViews(ctx, league.id);
  const closed = views.filter((v) => v.slotStatus === "closed").length;
  return { embeds: [buildLeagueCard(league, views)], components: buildLeagueCardButtons(league, closed) };
}

async function requireActiveLeague(interaction: Replyable, ctx: AppContext, leagueId: number): Promise<League | null> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) {
    await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL });
    return null;
  }
  if (league.status !== "active") {
    await interaction.reply({ ...msg.error("Bu işlem yalnızca devam eden ligde yapılır.", "Lig devam etmiyor"), ...EPHEMERAL });
    return null;
  }
  return league;
}

// ---------------------------------------------------------------- Liste / seçim

async function handlePanel(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const season = await requireSeason(interaction, ctx);
  if (!season) return;
  const leagues = listLeagues(ctx.db, season.id).map((league) => ({ league, teamCount: getLeagueTeamIds(ctx.db, league.id).length }));
  await interaction.reply({ ...buildLeagueManager(season.number, leagues), ...EPHEMERAL });
}

async function handleSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext): Promise<void> {
  const league = findLeagueById(ctx.db, Number.parseInt(interaction.values[0] ?? "", 10));
  if (!league || league.guildId !== interaction.guildId) return void (await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL }));
  await interaction.reply({ ...leagueCardPayload(ctx, league), ...EPHEMERAL });
}

// ---------------------------------------------------------------- Oluştur / düzenle

async function handleCreateButton(interaction: ButtonInteraction<"cached">, ctx: AppContext): Promise<void> {
  const season = await requireSeason(interaction, ctx);
  if (!season) return;
  const teams = eligibleTeams(ctx, season.id, null);
  if (teams.length < 2) {
    await interaction.reply({
      ...msg.error(`Lig kurmak için en az 2 onaylı ve boşta takım gerekir (şu an ${teams.length}).`, "Lig oluşturulamadı"),
      ...EPHEMERAL,
    });
    return;
  }
  await interaction.showModal(buildLeagueModal(LIG_IDS.createForm, `Sezon ${season.number} — Lig Oluştur`, teams));
}

async function handleEditButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) return void (await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL }));
  if (league.status !== "waiting") {
    await interaction.reply({ ...msg.error("Lig başladı; takımlar ve ayarlar artık değiştirilemez.", "Düzenlenemez"), ...EPHEMERAL });
    return;
  }
  const teams = eligibleTeams(ctx, league.seasonId, league.id);
  await interaction.showModal(
    buildLeagueModal(LIG_IDS.editForm(league.id), `Düzenle — ${league.name}`, teams, {
      name: league.name,
      teamCount: league.teamCount,
      teamIds: getLeagueTeamIds(ctx.db, league.id),
      fixtureChannelId: league.fixtureChannelId,
      standingsChannelId: league.standingsChannelId,
    }),
  );
}

/** Hem oluşturma (editId=null) hem düzenleme aynı doğrulamadan geçer. */
async function handleForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, editId: number | null): Promise<void> {
  const fail = (text: string) => interaction.reply({ ...msg.error(text, LEAGUE_FAILED), ...EPHEMERAL });

  let editing: League | null = null;
  if (editId !== null) {
    editing = findLeagueById(ctx.db, editId);
    if (!editing || editing.guildId !== interaction.guildId) return void (await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL }));
    if (editing.status !== "waiting") return void (await fail("Lig başladı; artık düzenlenemez."));
  }
  const season = editing ? { id: editing.seasonId } : getCurrentSeason(ctx.db, interaction.guildId);
  if (!season) return void (await interaction.reply({ ...NO_SEASON, ...EPHEMERAL }));

  const name = validateLeagueName(interaction.fields.getTextInputValue(LIG_FIELDS.name));
  if (!name.ok) return void (await fail(name.error));
  const count = validateTeamCount(interaction.fields.getTextInputValue(LIG_FIELDS.count));
  if (!count.ok) return void (await fail(count.error));
  const selection = validateTeamSelection(count.value, interaction.fields.getStringSelectValues(LIG_FIELDS.teams) ?? []);
  if (!selection.ok) return void (await fail(selection.error));

  const fixture = interaction.fields.getSelectedChannels(LIG_FIELDS.fixture, false, [ChannelType.GuildText])?.first();
  const standings = interaction.fields.getSelectedChannels(LIG_FIELDS.standings, false, [ChannelType.GuildText])?.first();
  if (!fixture || !standings) return void (await fail("Fikstür ve puan durumu kanalları seçilmeli."));

  // Seçilen takımlar hâlâ uygun mu? (form açıkken onay/lig durumu değişmiş olabilir)
  const eligible = new Map(eligibleTeams(ctx, season.id, editing?.id ?? null).map((t) => [t.id, t]));
  const invalid = selection.value.filter((id) => !eligible.has(id));
  if (invalid.length > 0) {
    return void (await fail(`Bazı takımlar artık seçilemiyor (onaylı değil ya da başka ligde): ${invalid.map((id) => findApplicationById(ctx.db, id)?.name ?? `#${id}`).join(", ")}`));
  }

  const input: LeagueInput = {
    name: name.value,
    nameKey: teamNameKey(name.value),
    teamCount: count.value,
    fixtureChannelId: fixture.id,
    standingsChannelId: standings.id,
    teamIds: selection.value,
  };
  const teamNames = selection.value.map((id) => eligible.get(id)!.name);

  let league: League;
  try {
    if (editing) {
      const beforeTeams = getLeagueTeamIds(ctx.db, editing.id).map((id) => findApplicationById(ctx.db, id)?.name ?? `#${id}`);
      if (!updateLeague(ctx.db, editing.id, input)) return void (await fail("Lig artık düzenlenemiyor (durumu değişmiş)."));
      league = findLeagueById(ctx.db, editing.id)!;
      log.info("Lig düzenlendi", { leagueId: league.id, by: interaction.user.id, teams: selection.value });
      await interaction.reply({ ...leagueCardPayload(ctx, league), ...EPHEMERAL });
      await audit(ctx, interaction.guild, {
        action: "Lig düzenlendi",
        actorId: interaction.user.id,
        lines: [
          `**Lig:** ${editing.name}${editing.name !== league.name ? ` → ${league.name}` : ""} (#${league.id})`,
          `**Önce:** ${beforeTeams.join(", ")}`,
          `**Sonra:** ${teamNames.join(", ")}`,
          `**Kanallar:** fikstür ${channelMention(fixture.id)} · puan durumu ${channelMention(standings.id)}`,
        ],
      });
    } else {
      league = createLeague(ctx.db, { ...input, guildId: interaction.guildId, seasonId: season.id, createdBy: interaction.user.id });
      log.info("Lig oluşturuldu", { leagueId: league.id, by: interaction.user.id, teams: selection.value });
      await interaction.reply({ ...leagueCardPayload(ctx, league), ...EPHEMERAL });
      await audit(ctx, interaction.guild, {
        action: "Lig oluşturuldu",
        actorId: interaction.user.id,
        kind: "success",
        lines: [
          `**Lig:** ${league.name} (#${league.id}) — ${league.teamCount} takım, bekliyor`,
          `**Takımlar:** ${teamNames.join(", ")}`,
          `**Kanallar:** fikstür ${channelMention(fixture.id)} · puan durumu ${channelMention(standings.id)}`,
        ],
      });
    }
  } catch (err) {
    if (err instanceof LeagueNameTakenError) return void (await fail(`**${name.value}** adı bu sezonda başka bir ligde kullanılıyor.`));
    if (err instanceof TeamAlreadyInLeagueError) {
      const who = findApplicationById(ctx.db, err.teamId)?.name;
      return void (await fail(who ? `**${who}** az önce başka bir lige eklendi; tekrar dene.` : "Bir takım az önce başka bir lige eklendi; tekrar dene."));
    }
    throw err;
  }
}

// ---------------------------------------------------------------- Başlat

async function handleStartAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) return void (await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL }));
  if (league.status !== "waiting") return void (await interaction.reply({ ...msg.info("Lig zaten başlamış"), ...EPHEMERAL }));
  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  if (teamIds.length < 2) {
    return void (await interaction.reply({ ...msg.error("Ligde en az 2 takım olmalı.", "Lig başlatılamadı"), ...EPHEMERAL }));
  }
  if (teamIds.length !== league.teamCount) {
    return void (await interaction.reply({
      ...msg.error(`Takım sayısı ${league.teamCount} ama ligde ${teamIds.length} takım var. Önce **Düzenle** ile eşitle.`, "Lig başlatılamadı"),
      ...EPHEMERAL,
    }));
  }
  const embed = ui.warning(
    `${league.name} başlatılsın mı?`,
    [
      `**${teamIds.length} takım**, **${totalRounds(teamIds.length)} hafta** (çift devre; 1 hafta = 1 gün).`,
      `Fikstür üretilip ${channelMention(league.fixtureChannelId)} kanalına, puan durumu ${channelMention(league.standingsChannelId)} kanalına atılacak.`,
      "Başladıktan sonra takımlar **değiştirilemez**.",
    ].join("\n"),
  );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(LIG_IDS.startConfirm(league.id)).setLabel("Evet, ligi başlat").setEmoji("▶️").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({ embeds: [embed], components: [row], ...EPHEMERAL });
}

async function handleStart(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  // Fikstür gönderimi ağ işlemi; önce "bekle".
  await interaction.deferReply(EPHEMERAL);
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) return void (await interaction.editReply(NOT_FOUND));
  if (league.status !== "waiting") return void (await interaction.editReply(msg.info("Lig zaten başlamış")));

  const teamIds = getLeagueTeamIds(ctx.db, league.id);
  if (teamIds.length < 2 || teamIds.length !== league.teamCount) {
    return void (await interaction.editReply(msg.error("Takım sayısı ile ligdeki takımlar eşleşmiyor; önce **Düzenle**.", "Lig başlatılamadı")));
  }
  const missingChannels = missingLeagueChannels(league);
  if (missingChannels.length > 0) {
    return void (await interaction.editReply(msg.error(`Ligin kanalları eksik: ${missingChannels.join(", ")}. Önce lig kartındaki **Kanallar** ile ayarla.`, "Lig başlatılamadı")));
  }

  const fixture = generateDoubleRoundRobin(teamIds);
  const firstPostAt = nextPostAt(new Date());
  if (!startLeague(ctx.db, league.id, fixture, firstPostAt)) {
    // Aynı anda ikinci tıklama.
    return void (await interaction.editReply(msg.info("Lig zaten başlamış")));
  }
  const started = findLeagueById(ctx.db, league.id)!;
  log.info("Lig başlatıldı", { leagueId: league.id, by: interaction.user.id, teams: teamIds.length, matches: fixture.length, nextPostAt: firstPostAt.toISOString() });

  // Fikstür hafta hafta, kendi gününde atılır (tüm haftalar asla toplu atılmaz). Başlangıçta yalnızca boş puan tablosu.
  const warnings: string[] = [];
  const w = await postStandings(interaction.guild, ctx, started, 0);
  if (w) warnings.push(w);
  // Duyuru kanalına "N. Sezon Takımları" (TYL takımlar listesi pratiği); kanal ayarlı değilse yalnızca uyarı.
  const wa = await postAnnouncement(ctx, interaction.guild, started, await seasonTeamsPayload(ctx, interaction.guildId, started.name, getSeasonById(ctx.db, started.seasonId)?.number ?? 0, leagueTeamViews(ctx, started.id).map((v) => ({ ...announcedTeam(v), id: v.id }))));
  if (wa) warnings.push(wa);

  const rounds = totalRounds(teamIds.length);
  const done = ui.success(`${league.name} başladı`, startedLine(firstPostAt, rounds));
  await interaction.editReply({ embeds: [withWarnings(done, warnings), buildLeagueCard(started, leagueTeamViews(ctx, started.id))] });
  await audit(ctx, interaction.guild, {
    action: "Lig başlatıldı",
    actorId: interaction.user.id,
    kind: "success",
    lines: [
      `**Lig:** ${league.name} (#${league.id}) — ${teamIds.length} takım, ${rounds} hafta, ${fixture.length} maç`,
      `**Fikstür:** ${channelMention(league.fixtureChannelId)} · **Puan durumu:** ${channelMention(league.standingsChannelId)}`,
      ...warnings.map((w) => `⚠️ ${w}`),
    ],
  });
}

// ---------------------------------------------------------------- Lig kanalları (ana yönetici)

/** Bitmemiş lig (bekleyen ya da aktif); kanallar her ikisinde de değiştirilebilir. */
async function requireOpenLeague(interaction: Replyable, ctx: AppContext, leagueId: number): Promise<League | null> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) {
    await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL });
    return null;
  }
  if (league.status === "finished") {
    await interaction.reply({ ...msg.info("Lig kapatılmış", "Arşivlenmiş ligin kanalları değiştirilemez."), ...EPHEMERAL });
    return null;
  }
  return league;
}

async function handleChannelsButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireOpenLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.reply({ ...buildLeagueChannelChooser(league), ...EPHEMERAL });
}

async function handleChannelsGroup(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number, group: LeagueChannelGroup): Promise<void> {
  const league = await requireOpenLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.showModal(buildLeagueChannelsModal(league, group));
}

async function handleChannelsForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, leagueId: number, group: LeagueChannelGroup): Promise<void> {
  const league = await requireOpenLeague(interaction, ctx, leagueId);
  if (!league) return;
  const me = interaction.guild.members.me;
  const patch: Partial<Record<LeagueChannelKey, string>> = {};
  const lines: string[] = [];
  const changed: string[] = [];
  const warnings: string[] = [];
  for (const s of leagueChannelsOf(group)) {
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
  if (changed.length === 0) {
    await interaction.reply({ ...msg.info("Değişiklik yok", lines.join("\n") || "Kanal seçilmedi."), ...EPHEMERAL });
    return;
  }
  if (!setLeagueChannels(ctx.db, league.id, patch)) {
    await interaction.reply({ ...msg.error("Lig kanalları kaydedilemedi (lig kapatılmış olabilir)."), ...EPHEMERAL });
    return;
  }
  log.info("Lig kanalları ayarlandı", { leagueId: league.id, group, changed: changed.length, by: interaction.user.id });
  const fresh = findLeagueById(ctx.db, league.id)!;
  await interaction.reply({ embeds: [withWarnings(ui.success(`${league.name} — kanallar ayarlandı`, lines.join("\n")), warnings), buildLeagueCard(fresh, leagueTeamViews(ctx, fresh.id))], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Lig kanalları ayarlandı",
    actorId: interaction.user.id,
    lines: [`**Lig:** ${league.name} (#${league.id})`, ...changed, ...warnings.map((w) => `⚠️ ${w}`)],
  });
}

// ---------------------------------------------------------------- Transfer dönemi (ana yönetici)

async function handleTransferWindow(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number, open: boolean): Promise<void> {
  const league = findLeagueById(ctx.db, leagueId);
  if (!league || league.guildId !== interaction.guildId) return void (await interaction.reply({ ...NOT_FOUND, ...EPHEMERAL }));
  await interaction.deferReply(EPHEMERAL);
  const r = open ? await openTransferWindow(ctx, interaction.guild, league, interaction.user.id) : await closeTransferWindow(ctx, interaction.guild, league, interaction.user.id);
  if (!r.ok) return void (await interaction.editReply(msg.error(r.error, open ? "Transfer dönemi açılamadı" : "Transfer dönemi kapatılamadı")));
  const fresh = findLeagueById(ctx.db, league.id)!;
  const done = open
    ? ui.success("Transfer dönemi açıldı", `Transfer kanalına butonlu mesaj atıldı: kaptanlar **Oyuncu Transfer Et / Oyuncu Feshle**, oyuncular **Kendini Feshle** kullanabilir. Talepler yetkili onayına düşer.`)
    : ui.success("Transfer dönemi kapandı", "Transfer kanalındaki butonlar kapatıldı; kapanış mesajı atıldı.");
  await interaction.editReply({ embeds: [withWarnings(done, r.warning ? [r.warning] : []), buildLeagueCard(fresh, leagueTeamViews(ctx, fresh.id))], components: buildLeagueCardButtons(fresh, leagueTeamViews(ctx, fresh.id).filter((v) => v.slotStatus === "closed").length) });
  await audit(ctx, interaction.guild, { action: open ? "Transfer dönemi açıldı" : "Transfer dönemi kapandı", actorId: interaction.user.id, lines: [`**Lig:** ${league.name} (#${league.id})`] });
}

// ---------------------------------------------------------------- Takım kapat

/** Kapatınca hemen hükmen yazılacak maçlar: sırası gelmiş, oynanmamış ve sonucu bildirilmemiş (closeLeagueTeam ile aynı koşul). */
function dueForfeitMatches(ctx: AppContext, league: League, teamId: number) {
  return listMatches(ctx.db, league.id).filter(
    (m) => m.status === "scheduled" && m.round <= league.lastPostedRound && (m.homeTeamId === teamId || m.awayTeamId === teamId) && !findReportByMatch(ctx.db, m.id),
  );
}

/** Kapatmada hemen hükmen yazılan maçlar sonuç kanalına "( Hükmen )" olarak düşer (sonraki haftalarda paylaşımın yaptığı gibi). */
async function announceCloseForfeits(ctx: AppContext, guild: Guild, league: League, matchIds: ReadonlySet<number>): Promise<string[]> {
  const warnings = new Set<string>();
  for (const m of listMatches(ctx.db, league.id)) {
    if (!matchIds.has(m.id) || m.status !== "forfeit" || m.homeScore === null || m.awayScore === null) continue;
    const r = await postResultMessage(ctx, guild, league.resultsChannelId, { leagueId: m.leagueId, round: m.round, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homeScore: m.homeScore, awayScore: m.awayScore, stats: [], note: "Hükmen" });
    if (r.warning) warnings.add(r.warning);
  }
  return [...warnings];
}

async function handleCloseButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const views = leagueTeamViews(ctx, league.id);
  if (views.filter((v) => v.slotStatus === "active").length === 0) {
    return void (await interaction.reply({ ...msg.error("Kapatılacak aktif takım kalmadı."), ...EPHEMERAL }));
  }
  await interaction.reply({ ...buildCloseTeamSelect(league, views), ...EPHEMERAL });
}

async function handleCloseSelect(interaction: StringSelectMenuInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const teamId = Number.parseInt(interaction.values[0] ?? "", 10);
  const slot = listLeagueSlots(ctx.db, league.id).find((s) => s.teamId === teamId);
  const app = findApplicationById(ctx.db, teamId);
  if (!slot || !app || slot.status !== "active") {
    return void (await interaction.reply({ ...msg.error("Bu takım ligde aktif değil."), ...EPHEMERAL }));
  }
  const due = dueForfeitMatches(ctx, league, teamId).length;
  await interaction.reply({ ...buildCloseConfirm(league, { id: app.id, name: app.name }, due), ...EPHEMERAL });
}

async function handleCloseConfirm(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number, teamId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const app = findApplicationById(ctx.db, teamId);
  if (!app) return void (await interaction.reply({ ...msg.error("Takım bulunamadı."), ...EPHEMERAL }));

  const dueIds = new Set(dueForfeitMatches(ctx, league, teamId).map((m) => m.id));
  const result = closeLeagueTeam(ctx.db, league.id, teamId, interaction.user.id, league.lastPostedRound, FORFEIT_SCORE);
  if (!result.ok) {
    // Aynı anda ikinci tıklama ya da takım zaten kapalı.
    return void (await interaction.reply({ ...msg.info("Bu takım zaten kapatılmış"), ...EPHEMERAL }));
  }
  // Canlı tablo ve sonuç görselleri ağ işlemi; önce "bekle" (3 sn sınırı).
  await interaction.deferReply(EPHEMERAL);
  log.info("Lig takımı kapatıldı", { leagueId: league.id, teamId, by: interaction.user.id, forfeited: result.forfeited });
  // Dağıtan kaptanlara sonraki sezon kaptanlık yasağı (kullanıcı kararı 2026-09-20).
  const seasonNumber = getSeasonById(ctx.db, league.seasonId)?.number ?? 0;
  const banned = getRoster(ctx.db, teamId).filter((m) => m.role !== "player");
  for (const m of banned) setCaptainBan(ctx.db, m.playerId, seasonNumber + 1);
  await refreshLiveStandings(ctx, interaction.guild, league.id);

  const done = ui.success(
    `${app.name} kapatıldı`,
    [
      `**${league.name}** liginde slot boşaldı; yerine takım geçene kadar maçları sırası geldikçe hükmen (rakip ${FORFEIT_SCORE}-0).`,
      result.forfeited > 0 ? `Sırası gelmiş **${result.forfeited} maç** hükmen yazıldı.` : "Hemen hükmen yazılan maç olmadı.",
      "Yerine takım almak için lig kartındaki **Takım Geçir** butonunu kullan.",
    ].join("\n"),
  );
  const warnings = await announceCloseForfeits(ctx, interaction.guild, league, dueIds);
  await interaction.editReply({ embeds: [withWarnings(done, warnings), buildLeagueCard(league, leagueTeamViews(ctx, league.id))] });
  await audit(ctx, interaction.guild, {
    action: "Lig takımı kapatıldı",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [
      `**Lig:** ${league.name} (#${league.id}) · **Takım:** ${app.name} (#${app.id})`,
      `**Hemen hükmen:** ${result.forfeited} maç · sonraki haftalar sırası geldikçe hükmen`,
      `**Kaptanlık yasağı (${seasonNumber + 1}. sezon dahil):** ${banned.map((m) => m.gameName).join(", ") || "—"}`,
    ],
  });
}

// ---------------------------------------------------------------- Telafi günü ve yetkili araçları (ana yönetici)

async function handleMakeupAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  if (league.lastPostedRound === 0) return void (await interaction.reply({ ...msg.error("Lig henüz başlamadı."), ...EPHEMERAL }));
  const pending = listMatchesPlayedIn(ctx.db, league.id, league.lastPostedRound + 1).filter((m) => m.round <= league.lastPostedRound && m.status === "scheduled");
  if (pending.length === 0) return void (await interaction.reply({ ...msg.info("Telafi günü gerekmiyor", "Sıradaki haftaya ertelenmiş maç yok."), ...EPHEMERAL }));
  const names = pending.map((m) => `• ${findApplicationById(ctx.db, m.homeTeamId)?.name ?? "?"} – ${findApplicationById(ctx.db, m.awayTeamId)?.name ?? "?"} (${m.round}. hafta)`);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(LIG_IDS.makeupConfirm(league.id)).setLabel("Evet, telafi günü ekle").setEmoji("📅").setStyle(ButtonStyle.Primary),
  );
  await interaction.reply({
    ...msg.warning("Telafi günü eklensin mi?", [`Ertelenmiş **${pending.length} maç** bugüne geri alınır, saat ayarlaması bugün için yeniden açılır; sıradaki hafta **bir gün sonra** atılır (hafta numarası ilerlemez).`, ...names].join("\n")),
    components: [row],
    ...EPHEMERAL,
  });
}

async function handleMakeup(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.deferUpdate();
  const ids = addMakeupDay(ctx.db, league.id, league.lastPostedRound);
  if (ids.length === 0) return void (await interaction.followUp({ ...msg.info("Ertelenmiş maç kalmamış"), ...EPHEMERAL }));
  const fresh = findLeagueById(ctx.db, league.id)!;
  const deadline = scheduleDeadline(new Date(), fresh.nextPostAt ? new Date(fresh.nextPostAt) : null);
  // Yalnızca geri alınan maçlar için saat ayarlaması yeniden açılır (haftanın diğer maçlarına dokunulmaz).
  openSchedulingFor(ctx.db, ids, league.id, league.lastPostedRound, deadline);
  log.info("Telafi günü eklendi", { leagueId: league.id, round: league.lastPostedRound, matches: ids.length, nextPostAt: fresh.nextPostAt, by: interaction.user.id });
  const w = await postScheduleStart(ctx, interaction.guild, fresh, league.lastPostedRound, deadline);
  await openMatchThreads(ctx, interaction.guild, league.id, league.lastPostedRound);
  await interaction.followUp({ embeds: [withWarnings(ui.success("Telafi günü eklendi", `${ids.length} ertelenmiş maç bugüne alındı; saat ayarlama mesajı ve maç konuları yeniden açıldı. Sıradaki hafta: ${fresh.nextPostAt ? `<t:${Math.floor(new Date(fresh.nextPostAt).getTime() / 1000)}:F>` : "—"}`), w ? [w] : [])], ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Telafi günü eklendi", actorId: interaction.user.id, lines: [`**Lig:** ${league.name} · ${league.lastPostedRound}. hafta · ${ids.length} maç`] });
}

async function handleSettleNow(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.deferReply(EPHEMERAL);
  await settleOpenForRound(ctx, interaction.guild, league.id, league.lastPostedRound);
  log.info("Saat süreleri elle işletildi", { leagueId: league.id, round: league.lastPostedRound, by: interaction.user.id });
  await interaction.editReply(msg.success("Saat süreleri işletildi", "Bu haftanın açık saat ayarlamaları karara bağlandı (teklif yok → süre doldu, tek teklif → hükmen, iki teklif → ortası)."));
  await audit(ctx, interaction.guild, { action: "Saat süreleri elle işletildi", actorId: interaction.user.id, lines: [`**Lig:** ${league.name} · ${league.lastPostedRound}. hafta`] });
}

async function handlePostNowAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(LIG_IDS.postNowConfirm(league.id)).setLabel("Evet, şimdi at").setEmoji("⏩").setStyle(ButtonStyle.Danger),
  );
  await interaction.reply({
    ...msg.warning("Sıradaki hafta şimdi atılsın mı?", `Bu, ${league.lastPostedRound > 0 ? `**${league.lastPostedRound}. haftayı kapatır** (bildirilmemiş maçlar 0-0/puansız, açık saat ayarlamaları karara bağlanır) ve ` : ""}sıradaki haftayı 1 dakika içinde paylaşır. Günlük kadans bugünkü saate göre devam eder.`),
    components: [row],
    ...EPHEMERAL,
  });
}

async function handlePostNow(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.deferUpdate();
  if (!postNow(ctx.db, league.id)) return void (await interaction.followUp({ ...msg.error("Paylaşım tetiklenemedi (lig bitmiş olabilir)."), ...EPHEMERAL }));
  log.info("Sıradaki hafta elle tetiklendi", { leagueId: league.id, by: interaction.user.id });
  await interaction.followUp({ ...msg.success("Sıradaki hafta tetiklendi", "Sıradaki hafta 1 dakika içinde paylaşılır."), ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Sıradaki hafta elle tetiklendi", actorId: interaction.user.id, lines: [`**Lig:** ${league.name}`] });
}

async function handleKingsNow(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  if (league.lastPostedRound === 0) return void (await interaction.reply({ ...msg.error("Henüz hafta paylaşılmadı."), ...EPHEMERAL }));
  await interaction.deferReply(EPHEMERAL);
  // Tüm haftalar atıldıysa (son 02:00 geçti) biten hafta son haftadır; yoksa oynanmakta olan haftadan bir önceki.
  const round = league.nextPostAt === null ? league.lastPostedRound : Math.max(1, league.lastPostedRound - 1);
  const warnings = await postKings(ctx, interaction.guild, league, round, { late: true });
  await interaction.editReply({ embeds: [withWarnings(ui.success("Krallık yeniden hesaplandı", `${round}. hafta ödülleri ve sezon liderleri krallık kanalına yeniden atıldı.`), warnings)] });
  await audit(ctx, interaction.guild, { action: "Krallık elle yeniden hesaplandı", actorId: interaction.user.id, lines: [`**Lig:** ${league.name} · ${round}. hafta`] });
}

// ---------------------------------------------------------------- Ligi kapat ve arşivle (ana yönetici)

async function handleFinishAsk(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const blockers = closeBlockers(ctx.db, league);
  if (blockers.length > 0) return void (await interaction.reply({ ...msg.error(blockers.map((b) => `• ${b}`).join("\n"), "Lig henüz kapatılamaz"), ...EPHEMERAL }));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(LIG_IDS.finishConfirm(league.id)).setLabel("Evet, kapat ve arşivle").setEmoji("🏁").setStyle(ButtonStyle.Success),
  );
  await interaction.reply({
    ...msg.warning("Lig kapatılsın mı?", "Tablo kilitlenir (onay geri alma / itiraz kapanır), final tablo + şampiyon + krallar + sezonun takımı arşive yazılır ve puan/krallık kanallarına sezon özeti atılır. Geri alınamaz."),
    components: [row],
    ...EPHEMERAL,
  });
}

async function handleFinish(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  await interaction.deferUpdate();
  const rounds = maxRound(ctx.db, league.id);
  const archive = archiveLeague(ctx.db, league, rounds);
  if (!archive) return void (await interaction.followUp({ ...msg.error(closeBlockers(ctx.db, league).map((b) => `• ${b}`).join("\n") || "Lig az önce kapatılmış.", "Lig kapatılamadı"), ...EPHEMERAL }));
  log.info("Lig kapatıldı ve arşivlendi", { leagueId: league.id, champion: archive.championName, by: interaction.user.id });
  const warnings = await postSeasonSummary(ctx, interaction.guild, findLeagueById(ctx.db, league.id)!, archive, rounds);
  await interaction.followUp({ embeds: [withWarnings(ui.success("Lig kapatıldı ve arşivlendi", `Şampiyon: **${archive.championName ?? "—"}**. Onur listesi: \`/gecmis sezon:${archive.seasonNumber}\``), warnings)], ...EPHEMERAL });
  await audit(ctx, interaction.guild, { action: "Lig kapatıldı ve arşivlendi", actorId: interaction.user.id, kind: "success", lines: [`**Lig:** ${league.name} · Sezon ${archive.seasonNumber} · Şampiyon: ${archive.championName ?? "—"}`] });
}

// ---------------------------------------------------------------- Takım geçir

async function handleReplaceButton(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const closed = leagueTeamViews(ctx, league.id).filter((v) => v.slotStatus === "closed");
  if (closed.length === 0) {
    return void (await interaction.reply({ ...msg.error("Bu ligde kapalı slot yok; önce **Takım Kapat**.", "Takım geçirilemedi"), ...EPHEMERAL }));
  }
  const pool = eligibleTeams(ctx, league.seasonId, null);
  if (pool.length === 0) {
    return void (await interaction.reply({
      ...msg.error("Havuzda takım yok: sezonun onaylı ve ligde olmayan takımı bulunmuyor. Yeni takım için `/basvuru ac` ile başvuruları açıp onaylayın.", "Takım geçirilemedi"),
      ...EPHEMERAL,
    }));
  }
  await interaction.showModal(buildReplaceModal(league, closed, pool));
}

async function handleReplaceForm(interaction: ModalSubmitInteraction<"cached">, ctx: AppContext, leagueId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const fail = (text: string) => interaction.reply({ ...msg.error(text, "Takım geçirilemedi"), ...EPHEMERAL });

  const closedId = Number.parseInt(interaction.fields.getStringSelectValues(LIG_FIELDS.closedTeam)[0] ?? "", 10);
  const newId = Number.parseInt(interaction.fields.getStringSelectValues(LIG_FIELDS.newTeam)[0] ?? "", 10);
  const closedApp = findApplicationById(ctx.db, closedId);
  const newApp = findApplicationById(ctx.db, newId);
  if (!closedApp || !newApp) return void (await fail("Takım seçimi geçersiz."));
  if (!eligibleTeams(ctx, league.seasonId, null).some((t) => t.id === newId)) {
    return void (await fail(`**${newApp.name}** artık havuzda değil (onaylı değil ya da başka ligde).`));
  }

  let transferred: number;
  try {
    ({ transferred } = replaceLeagueTeam(ctx.db, league.id, closedId, newId, interaction.user.id, league.lastPostedRound));
  } catch (err) {
    if (err instanceof SlotReplaceError) return void (await fail(err.message));
    throw err;
  }
  // Duyuru görseli çizilip yükleniyor; önce "bekle" (3 sn sınırı).
  await interaction.deferReply(EPHEMERAL);
  log.info("Lig takımı geçirildi", { leagueId: league.id, closedId, newId, by: interaction.user.id, transferred });
  // Duyuru: "X takımı yerine Y takımı lige dahil olmuştur" (yeni takımın kaptanları etiketli, logo ekli).
  const newView = leagueTeamViews(ctx, league.id).find((v) => v.id === newId);
  const wa = await postAnnouncement(
    ctx,
    interaction.guild,
    league,
    await teamReplacedPayload(ctx, league.name, getSeasonById(ctx.db, league.seasonId)?.number ?? null, closedApp, newApp, newView ? announcedTeam(newView) : { name: newApp.name, roleId: newApp.roleId, captainIds: [] }),
  );

  const done = ui.success(
    `${newApp.name} lige geçti`,
    [
      `**${closedApp.name}** yerine **${newApp.name}** — slotu, puanı ve kalan **${transferred} maçı** devraldı.`,
      "Geçmiş sonuçlar ve hükmenler slota bağlı kalır; bir sonraki paylaşımdan itibaren yeni takım görünür.",
    ].join("\n"),
  );
  await interaction.editReply({ embeds: [withWarnings(done, wa ? [wa] : []), buildLeagueCard(league, leagueTeamViews(ctx, league.id))] });
  await audit(ctx, interaction.guild, {
    action: "Lig takımı geçirildi",
    actorId: interaction.user.id,
    kind: "success",
    lines: [
      `**Lig:** ${league.name} (#${league.id})`,
      `**Kapanan:** ${closedApp.name} (#${closedApp.id}) → **Yeni:** ${newApp.name} (#${newApp.id})`,
      `**Devralınan maç:** ${transferred} (hafta ${league.lastPostedRound + 1}'den itibaren)`,
    ],
  });
}
