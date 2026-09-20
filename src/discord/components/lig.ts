// Lig yönetimi akışları (yalnızca ana yönetici): liste → oluştur / seç → düzenle / başlat.
// Bütün cevaplar kişiye özel; asıl kayıt log kanalına düşer (audit).
// customId'ler: lig:panel | lig:olustur | lig:olusturform | lig:sec | lig:duzenle:<id> | lig:duzenleform:<id>
//               lig:baslat:<id> (onay sorusu) | lig:baslatonay:<id> (fikstür üret, kanallara gönder)
//               lig:kapat:<id> | lig:kapatsec:<id> | lig:kapatonay:<id>:<takım> | lig:gecir:<id> | lig:gecirform:<id>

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
  LeagueNameTakenError,
  SlotReplaceError,
  TeamAlreadyInLeagueError,
  closeLeagueTeam,
  createLeague,
  findLeagueById,
  getLeagueTeamIds,
  listLeagueSlots,
  listLeagues,
  replaceLeagueTeam,
  startLeague,
  teamsInLeagues,
  updateLeague,
  type League,
  type LeagueInput,
} from "../../db/leagues.ts";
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
import { getSeasonById } from "../../db/seasons.ts";
import { setCaptainBan } from "../../db/players.ts";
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

// ---------------------------------------------------------------- Takım kapat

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
  const due = listMatches(ctx.db, league.id).filter(
    (m) => m.status === "scheduled" && m.round <= league.lastPostedRound && (m.homeTeamId === teamId || m.awayTeamId === teamId),
  ).length;
  await interaction.reply({ ...buildCloseConfirm(league, { id: app.id, name: app.name }, due), ...EPHEMERAL });
}

async function handleCloseConfirm(interaction: ButtonInteraction<"cached">, ctx: AppContext, leagueId: number, teamId: number): Promise<void> {
  const league = await requireActiveLeague(interaction, ctx, leagueId);
  if (!league) return;
  const app = findApplicationById(ctx.db, teamId);
  if (!app) return void (await interaction.reply({ ...msg.error("Takım bulunamadı."), ...EPHEMERAL }));

  const result = closeLeagueTeam(ctx.db, league.id, teamId, interaction.user.id, league.lastPostedRound, FORFEIT_SCORE);
  if (!result.ok) {
    // Aynı anda ikinci tıklama ya da takım zaten kapalı.
    return void (await interaction.reply({ ...msg.info("Bu takım zaten kapatılmış."), ...EPHEMERAL }));
  }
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
  await interaction.reply({ embeds: [done, buildLeagueCard(league, leagueTeamViews(ctx, league.id))], ...EPHEMERAL });
  await audit(ctx, interaction.guild, {
    action: "Lig takımı kapatıldı",
    actorId: interaction.user.id,
    kind: "warning",
    lines: [
      `**Lig:** ${league.name} (#${league.id}) · **Takım:** ${app.name} (#${app.id})`,
      `**Hemen hükmen:** ${result.forfeited} maç · sonraki haftalar sırası geldikçe hükmen`,
      `**Kaptanlık yasağı (${seasonNumber + 1}. sezona kadar):** ${banned.map((m) => m.gameName).join(", ") || "—"}`,
    ],
  });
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
  log.info("Lig takımı geçirildi", { leagueId: league.id, closedId, newId, by: interaction.user.id, transferred });

  const done = ui.success(
    `${newApp.name} lige geçti`,
    [
      `**${closedApp.name}** yerine **${newApp.name}** — slotu, puanı ve kalan **${transferred} maçı** devraldı.`,
      "Geçmiş sonuçlar ve hükmenler slota bağlı kalır; bir sonraki paylaşımdan itibaren yeni takım görünür.",
    ].join("\n"),
  );
  await interaction.reply({ embeds: [done, buildLeagueCard(league, leagueTeamViews(ctx, league.id))], ...EPHEMERAL });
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
