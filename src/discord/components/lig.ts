// Lig yönetimi akışları (yalnızca ana yönetici): liste → oluştur / seç → düzenle / başlat.
// Bütün cevaplar kişiye özel; asıl kayıt log kanalına düşer (audit).
// customId'ler: lig:panel | lig:olustur | lig:olusturform | lig:sec | lig:duzenle:<id> | lig:duzenleform:<id>
//               lig:baslat:<id> (onay sorusu) | lig:baslatonay:<id> (fikstür üret, kanallara gönder)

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
  TeamAlreadyInLeagueError,
  createLeague,
  findLeagueById,
  getLeagueTeamIds,
  listLeagues,
  startLeague,
  teamsInLeagues,
  updateLeague,
  type League,
  type LeagueInput,
} from "../../db/leagues.ts";
import { getCurrentSeason, type Season } from "../../db/seasons.ts";
import { findApplicationById, getRoster, listApplications } from "../../db/teams.ts";
import {
  LIG_FIELDS,
  LIG_IDS,
  buildLeagueCard,
  buildLeagueCardButtons,
  buildLeagueManager,
  buildLeagueModal,
  type LeagueTeamView,
  type TeamOption,
} from "../../lig/panel.ts";
import { generateDoubleRoundRobin, totalRounds } from "../../lig/fixture.ts";
import { postStandings } from "../../lig/post.ts";
import { startedLine } from "../../lig/render.ts";
import { nextPostAt } from "../../lig/schedule.ts";
import { validateLeagueName, validateTeamCount, validateTeamSelection } from "../../lig/validation.ts";
import { log } from "../../logger.ts";
import { teamNameKey } from "../../takim/validation.ts";
import { audit } from "../audit.ts";
import { isMainAdmin } from "../permissions.ts";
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
    const [, action, arg] = interaction.customId.split(":");
    const leagueId = arg ? Number.parseInt(arg, 10) : Number.NaN;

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
  const views: LeagueTeamView[] = [];
  for (const id of getLeagueTeamIds(ctx.db, leagueId)) {
    const app = findApplicationById(ctx.db, id);
    if (!app) continue;
    views.push({ id: app.id, name: app.name, roleId: app.roleId, roster: getRoster(ctx.db, app.id) });
  }
  return views;
}

function leagueCardPayload(ctx: AppContext, league: League) {
  return { embeds: [buildLeagueCard(league, leagueTeamViews(ctx, league.id))], components: buildLeagueCardButtons(league) };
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
