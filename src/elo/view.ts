// ELO / Rush / Ranked görünümleri (Discord mesajları ve formlar). Veritabanına dokunmaz.
// customId'ler: elo:gir:gk | elo:gir:fw | elo:cik (Rush kuyruğu)
//               elo:sonuc:<maç> | elo:sonucform:<maç> | elo:onay:<maç> | elo:itiraz:<maç> | elo:kesin:<maç>:<red|blue> | elo:iptal:<maç> (maç konusu)
//               elo:lobi:<mod> | elo:lobiform:<mod> | elo:kabul:<lobi> | elo:ayril:<lobi> | elo:ara:<lobi> | elo:durdur:<lobi> (Ranked)
//               elo:ceza | elo:cezaform | elo:kur | elo:sifirla | elo:sifirlaonay (yetkili paneli)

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
  UserSelectMenuBuilder,
  time,
  userMention,
} from "discord.js";
import type { EloMatch, EloRating, MatchPlayer, Party, PartyMember } from "../db/elo.ts";
import { UI_COLORS } from "../discord/ui.ts";
import {
  CONFIRMS_TO_FINAL,
  DAILY_MATCH_LIMIT,
  LOBBY_WAIT_MIN,
  MODES,
  QUEUE_IDLE_MS,
  RANKED_MODES,
  REPORT_AUTO_FINAL_MS,
  RUSH_GOALKEEPERS,
  RUSH_SIZE,
  START_RATING,
  levelBadge,
  type EloMode,
  type Team,
} from "./rating.ts";

export const ELO_IDS = {
  joinGk: "elo:gir:gk",
  joinFw: "elo:gir:fw",
  leave: "elo:cik",
  report: (matchId: number) => `elo:sonuc:${matchId}`,
  reportForm: (matchId: number) => `elo:sonucform:${matchId}`,
  confirm: (matchId: number) => `elo:onay:${matchId}`,
  dispute: (matchId: number) => `elo:itiraz:${matchId}`,
  decide: (matchId: number, winner: Team) => `elo:kesin:${matchId}:${winner}`,
  cancel: (matchId: number) => `elo:iptal:${matchId}`,
  lobby: (mode: EloMode) => `elo:lobi:${mode}`,
  lobbyForm: (mode: EloMode) => `elo:lobiform:${mode}`,
  accept: (partyId: number) => `elo:kabul:${partyId}`,
  leaveParty: (partyId: number) => `elo:ayril:${partyId}`,
  search: (partyId: number) => `elo:ara:${partyId}`,
  stopSearch: (partyId: number) => `elo:durdur:${partyId}`,
  penalty: "elo:ceza",
  penaltyForm: "elo:cezaform",
  setup: "elo:kur",
  reset: "elo:sifirla",
  resetConfirm: "elo:sifirlaonay",
} as const;

export const ELO_FIELDS = { redScore: "kirmizi", blueScore: "mavi", screenshot: "ss", players: "oyuncular", player: "oyuncu", points: "puan", ban: "yasak", reason: "sebep" } as const;

const FOOTER = "TPL Lig Botu · ELO";
export const ROOM_NAME = "TPL RUSH";
export const ROOM_PASSWORD = "TPL";

export interface PlayerLite {
  readonly playerId: number;
  readonly discordUserId: string;
  readonly gameName: string;
  readonly rating: number;
  readonly position?: "gk" | "fw" | null;
}

export const TEAM_LABEL: Record<Team, string> = { red: "🔴 Kırmızı", blue: "🔵 Mavi" };
const POS_LABEL = { gk: "Kaleci", fw: "Hücum" } as const;

function line(p: PlayerLite): string {
  return `${userMention(p.discordUserId)} **${p.gameName}**${p.position ? ` (${POS_LABEL[p.position]})` : ""} · ${p.rating} ${levelBadge(p.rating)}`;
}

// ---------------------------------------------------------------- Rush kuyruğu

export function buildRushQueueMessage(queue: readonly PlayerLite[]) {
  const gks = queue.filter((p) => p.position === "gk").length;
  const embed = new EmbedBuilder()
    .setColor(queue.length >= RUSH_SIZE ? UI_COLORS.warning : UI_COLORS.info)
    .setTitle("⚡ TPL Rush — Kuyruk")
    .setDescription(
      [
        `**${queue.length}/${RUSH_SIZE}** oyuncu · kaleci **${gks}/${RUSH_GOALKEEPERS}**`,
        queue.length > 0 ? queue.map((p, i) => `${i + 1}. ${line(p)}`).join("\n") : "*Kuyruk boş.*",
        "",
        `Kaleci ya da Hücum olarak gir. ${RUSH_SIZE} kişi ve tam ${RUSH_GOALKEEPERS} kaleci olunca bot ELO'ya göre dengeli iki takım kurar, maç konusu açılır.`,
        `-# ${Math.round(QUEUE_IDLE_MS / 60_000)} dk hareketsiz kalan kuyruktan düşer · günlük ${DAILY_MATCH_LIMIT} maç · herkes ${START_RATING} puanla başlar.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.joinGk).setLabel("Kuyruğa Gir — Kaleci").setEmoji("🧤").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.joinFw).setLabel("Kuyruğa Gir — Hücum").setEmoji("⚽").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.leave).setLabel("Kuyruktan Çık").setEmoji("🚪").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Maç kartı

export interface MatchView {
  readonly match: EloMatch;
  readonly red: PlayerLite[];
  readonly blue: PlayerLite[];
  readonly host: PlayerLite | null;
}

export function matchTitle(m: EloMatch): string {
  return `${MODES[m.mode].label} · Maç #${m.id}`;
}

export function buildMatchCard(v: MatchView) {
  const m = v.match;
  const avg = (t: readonly PlayerLite[]) => (t.length ? Math.round(t.reduce((s, p) => s + p.rating, 0) / t.length) : START_RATING);
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`⚔️ ${matchTitle(m)}`)
    .setDescription(
      [
        `**${TEAM_LABEL.red}** (ort. ${avg(v.red)})`,
        ...v.red.map(line),
        "",
        `**${TEAM_LABEL.blue}** (ort. ${avg(v.blue)})`,
        ...v.blue.map(line),
        "",
        `🏠 **Oda kuran:** ${v.host ? userMention(v.host.discordUserId) : "—"} → oda adı **${ROOM_NAME}**, şifre **${ROOM_PASSWORD}** (başka ad/şifre koyan ceza alır)`,
        `⏱️ Lobide bekleme en fazla **${LOBBY_WAIT_MIN} dk** · 7 dk tek yarı · beraberlikte **altın gol** · 3 P (2'şer dk)`,
        `📸 Maç bitince **Sonuç Bildir** (skor + ekran görüntüsü zorunlu); rakip takımdan ${CONFIRMS_TO_FINAL} onay ya da ${Math.round(REPORT_AUTO_FINAL_MS / 60_000)} dk itirazsız → kesinleşir.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.report(m.id)).setLabel("Sonuç Bildir").setEmoji("📸").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(ELO_IDS.cancel(m.id)).setLabel("Maçı İptal Et (yetkili)").setEmoji("🛑").setStyle(ButtonStyle.Danger),
  );
  const mentions = [...v.red, ...v.blue].map((p) => userMention(p.discordUserId)).join(" ");
  return { content: mentions, embeds: [embed], components: [row] };
}

export function buildReportModal(matchId: number): ModalBuilder {
  const score = (id: string, label: string) => new LabelBuilder().setLabel(label).setTextInputComponent(new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMaxLength(2).setPlaceholder("0-99").setRequired(true));
  return new ModalBuilder()
    .setCustomId(ELO_IDS.reportForm(matchId))
    .setTitle(`Sonuç Bildir — Maç #${matchId}`)
    .addLabelComponents(
      score(ELO_FIELDS.redScore, "Kırmızı takım skoru"),
      score(ELO_FIELDS.blueScore, "Mavi takım skoru"),
      new LabelBuilder()
        .setLabel("Skor ekran görüntüsü")
        .setDescription("Maç sonu skor tablosu (zorunlu). SS'siz maç geçersiz sayılır.")
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(ELO_FIELDS.screenshot).setMinValues(1).setMaxValues(1).setRequired(true)),
    );
}

export interface ReportView extends MatchView {
  readonly players: readonly MatchPlayer[];
  readonly reporter: PlayerLite | null;
}

/** Bildirilen sonuç kartı: skor, onaylar, itirazlar; rakip takım için Onayla / İtiraz, yetkili için Kesinleştir. */
export function buildReportCard(v: ReportView) {
  const m = v.match;
  const winner = m.redScore !== null && m.blueScore !== null ? (m.redScore > m.blueScore ? "red" : "blue") : null;
  const confirms = v.players.filter((p) => p.vote === "confirm").length;
  const disputes = v.players.filter((p) => p.vote === "dispute");
  const nameOf = (id: number) => [...v.red, ...v.blue].find((p) => p.playerId === id);
  const embed = new EmbedBuilder()
    .setColor(disputes.length > 0 ? UI_COLORS.error : UI_COLORS.warning)
    .setTitle(`📸 Sonuç bildirildi — Maç #${m.id}`)
    .setDescription(
      [
        `**${TEAM_LABEL.red} ${m.redScore ?? "?"} – ${m.blueScore ?? "?"} ${TEAM_LABEL.blue}**${winner ? ` · kazanan ${TEAM_LABEL[winner]}` : ""}`,
        `Bildiren: ${v.reporter ? userMention(v.reporter.discordUserId) : "—"} · ${m.reportedAt ? time(new Date(m.reportedAt), TimestampStyles.ShortTime) : ""}`,
        "",
        `✅ Onay: **${confirms}** · ❌ İtiraz: **${disputes.length}**${disputes.length > 0 ? ` (${disputes.map((d) => nameOf(d.playerId)).filter(Boolean).map((p) => userMention(p!.discordUserId)).join(" ")})` : ""}`,
        disputes.length > 0
          ? "⚠️ İtiraz var: yetkili **Kesinleştir** (kazananı seçerek) ya da **Maçı İptal Et** der."
          : `Rakip takımdan ${CONFIRMS_TO_FINAL} onay gelince ya da ${Math.round(REPORT_AUTO_FINAL_MS / 60_000)} dk içinde itiraz gelmezse otomatik kesinleşir.`,
      ].join("\n"),
    )
    .setImage(`attachment://${screenshotName(m)}`)
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.confirm(m.id)).setLabel("Onayla").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(ELO_IDS.dispute(m.id)).setLabel("İtiraz").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
  const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.decide(m.id, "red")).setLabel("Kesinleştir: Kırmızı (yetkili)").setEmoji("🔴").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(ELO_IDS.decide(m.id, "blue")).setLabel("Kesinleştir: Mavi (yetkili)").setEmoji("🔵").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(ELO_IDS.cancel(m.id)).setLabel("Maçı İptal Et (yetkili)").setEmoji("🛑").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row1, row2] };
}

export function screenshotName(m: EloMatch): string {
  const ext = m.screenshotPath?.split(".").pop() ?? "png";
  return `elo-${m.id}.${ext}`;
}

/** Kesinleşen sonuç: sonuç kanalına (ve konuya) — oyuncu başına değişim. */
export function buildResultMessage(v: MatchView, players: readonly MatchPlayer[], decidedBy: string | null, auto: boolean) {
  const m = v.match;
  const delta = (p: PlayerLite) => {
    const mp = players.find((x) => x.playerId === p.playerId);
    const d = mp && mp.ratingAfter !== null ? mp.ratingAfter - mp.ratingBefore : 0;
    return `${userMention(p.discordUserId)} ${mp?.ratingBefore ?? p.rating} → **${mp?.ratingAfter ?? p.rating}** (${d >= 0 ? "+" : ""}${d})`;
  };
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🏁 ${matchTitle(m)} — ${TEAM_LABEL.red} ${m.redScore ?? "?"} – ${m.blueScore ?? "?"} ${TEAM_LABEL.blue}`)
    .setDescription(
      [
        `Kazanan: **${m.winner ? TEAM_LABEL[m.winner] : "—"}**${auto ? " · otomatik kesinleşti" : decidedBy ? ` · kesinleştiren ${userMention(decidedBy)}` : ""}`,
        "",
        `**${TEAM_LABEL.red}**`,
        ...v.red.map(delta),
        "",
        `**${TEAM_LABEL.blue}**`,
        ...v.blue.map(delta),
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  if (m.screenshotPath) embed.setImage(`attachment://${screenshotName(m)}`);
  return { embeds: [embed] };
}

export function buildCancelledMessage(m: EloMatch, by: string) {
  return { embeds: [new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle(`🛑 ${matchTitle(m)} iptal edildi`).setDescription(`Puan işlenmedi. İptal eden: ${userMention(by)}`).setFooter({ text: FOOTER }).setTimestamp()] };
}

// ---------------------------------------------------------------- Liderlik tablosu

export interface LeaderRow extends EloRating {
  readonly gameName: string;
  readonly discordUserId: string;
}

export function buildLeaderboardMessage(boards: ReadonlyMap<EloMode, readonly LeaderRow[]>) {
  const embed = new EmbedBuilder().setColor(UI_COLORS.info).setTitle("🏆 ELO Liderlik Tablosu").setFooter({ text: `${FOOTER} · her sonuçta güncellenir` }).setTimestamp();
  for (const mode of ["rush", ...RANKED_MODES] as EloMode[]) {
    const rows = boards.get(mode) ?? [];
    embed.addFields({
      name: MODES[mode].label,
      value: rows.length > 0 ? rows.map((r, i) => `${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`} **${r.gameName}** — **${r.rating}** ${levelBadge(r.rating)} · ${r.wins}G ${r.losses}M`).join("\n").slice(0, 1024) : "Henüz maç yok.",
      inline: mode !== "rush",
    });
  }
  return { embeds: [embed] };
}

// ---------------------------------------------------------------- Ranked lobileri

export function buildRankedPanel() {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🎯 Ranked — Rekabetçi Eşleşme")
    .setDescription(
      [
        "FACEIT usulü: lobini kur, arkadaşlarını davet et, herkes kabul edince **Eşleşme Ara**. Bot aynı moddaki en yakın ELO'lu lobiyle eşleştirir; maç konusu açılır.",
        "Her modun kendi ELO'su ve seviyesi (Lv1–Lv10) vardır; sonuçlar Rush'taki gibi bildirilir ve onaylanır.",
        `-# Kayıtlı oyuncular · ELO yasağı olan giremez · günlük ${DAILY_MATCH_LIMIT} maç · eşleşme aralığı bekledikçe genişler.`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...RANKED_MODES.map((mode) => new ButtonBuilder().setCustomId(ELO_IDS.lobby(mode)).setLabel(`${MODES[mode].teamSize}v${MODES[mode].teamSize} Lobi Kur`).setStyle(ButtonStyle.Primary)),
  );
  return { embeds: [embed], components: [row] };
}

export function buildLobbyModal(mode: EloMode): ModalBuilder {
  const size = MODES[mode].teamSize;
  const modal = new ModalBuilder().setCustomId(ELO_IDS.lobbyForm(mode)).setTitle(`${size}v${size} Lobi Kur`);
  if (size > 1) {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel(`Takım arkadaşların (${size - 1} kişi)`)
        .setDescription("Kayıtlı oyuncular; hepsi kabul edince Eşleşme Ara açılır.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(ELO_FIELDS.players).setMinValues(size - 1).setMaxValues(size - 1)),
    );
  } else {
    modal.addLabelComponents(
      new LabelBuilder().setLabel("1v1 lobisi").setDescription("Tek kişisin; göndermeyle lobi açılır ve eşleşme aranır.").setTextInputComponent(new TextInputBuilder().setCustomId(ELO_FIELDS.reason).setStyle(TextInputStyle.Short).setMaxLength(1).setRequired(false).setPlaceholder("boş bırak")),
    );
  }
  return modal;
}

export interface PartyView {
  readonly party: Party;
  readonly members: ReadonlyArray<PartyMember & PlayerLite>;
  readonly searchingRange?: number;
}

export function buildLobbyCard(v: PartyView) {
  const p = v.party;
  const size = MODES[p.mode].teamSize;
  const ready = v.members.length === size && v.members.every((m) => m.accepted);
  const avg = v.members.length ? Math.round(v.members.reduce((s, m) => s + m.rating, 0) / v.members.length) : START_RATING;
  const status =
    p.status === "searching"
      ? `🔎 **Eşleşme aranıyor** — ort. ELO ${avg}${v.searchingRange ? ` · aralık ±${v.searchingRange}` : ""} · ${p.searchingSince ? time(new Date(p.searchingSince), TimestampStyles.RelativeTime) : ""}`
      : p.status === "matched"
        ? "⚔️ **Eşleşti** — maç konusuna bakın."
        : p.status === "closed"
          ? "🔒 Kapalı"
          : ready
            ? "✅ **Hazır** — lider **Eşleşme Ara** diyebilir."
            : "⏳ Davetlilerin kabulü bekleniyor.";
  const embed = new EmbedBuilder()
    .setColor(p.status === "searching" ? UI_COLORS.warning : p.status === "closed" ? UI_COLORS.neutral : UI_COLORS.info)
    .setTitle(`🎯 Lobi #${p.id} — ${MODES[p.mode].label}`)
    .setDescription([`Lider: ${userMention(v.members.find((m) => m.playerId === p.leaderPlayerId)?.discordUserId ?? "0")}`, ...v.members.map((m) => `${m.accepted ? "✅" : "⏳"} ${line(m)}`), "", status].join("\n"))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (p.status === "open" || p.status === "searching") {
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (p.status === "open") {
      if (size > 1) row.addComponents(new ButtonBuilder().setCustomId(ELO_IDS.accept(p.id)).setLabel("Kabul Et").setEmoji("✅").setStyle(ButtonStyle.Success));
      row.addComponents(new ButtonBuilder().setCustomId(ELO_IDS.search(p.id)).setLabel("Eşleşme Ara").setEmoji("🔎").setStyle(ButtonStyle.Primary).setDisabled(!ready));
    } else {
      row.addComponents(new ButtonBuilder().setCustomId(ELO_IDS.stopSearch(p.id)).setLabel("Aramayı Durdur").setEmoji("⏸️").setStyle(ButtonStyle.Secondary));
    }
    row.addComponents(new ButtonBuilder().setCustomId(ELO_IDS.leaveParty(p.id)).setLabel("Lobiden Ayrıl / Kapat").setEmoji("🚪").setStyle(ButtonStyle.Danger));
    components.push(row);
  }
  return { content: v.members.map((m) => userMention(m.discordUserId)).join(" "), embeds: [embed], components };
}

// ---------------------------------------------------------------- Yetkili: ceza ve sıfırlama

export function buildPenaltyModal(): ModalBuilder {
  const ban = new StringSelectMenuBuilder()
    .setCustomId(ELO_FIELDS.ban)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      new StringSelectMenuOptionBuilder().setValue("0").setLabel("Yasak yok (yalnızca puan)"),
      new StringSelectMenuOptionBuilder().setValue("1").setLabel("1 gün kuyruk yasağı"),
      new StringSelectMenuOptionBuilder().setValue("2").setLabel("2 gün kuyruk yasağı"),
      new StringSelectMenuOptionBuilder().setValue("7").setLabel("7 gün kuyruk yasağı"),
    );
  return new ModalBuilder()
    .setCustomId(ELO_IDS.penaltyForm)
    .setTitle("ELO Cezası (yetkili)")
    .addLabelComponents(
      new LabelBuilder().setLabel("Oyuncu").setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(ELO_FIELDS.player).setMinValues(1).setMaxValues(1)),
      new LabelBuilder().setLabel("Puan cezası").setDescription("Rush puanından düşer; örn. 50. 0 = puan yok.").setTextInputComponent(new TextInputBuilder().setCustomId(ELO_FIELDS.points).setStyle(TextInputStyle.Short).setValue("50").setMaxLength(4).setRequired(true)),
      new LabelBuilder().setLabel("Kuyruk yasağı").setStringSelectMenuComponent(ban),
      new LabelBuilder().setLabel("Sebep").setDescription("Örn. maç esnasında odadan çıktı, odaya gelmedi, kaleye geçmedi, sabote etti.").setTextInputComponent(new TextInputBuilder().setCustomId(ELO_FIELDS.reason).setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(true)),
    );
}

/** Ceza kartı. `player.rating` ceza sonrası Rush puanı; kartta "önce → sonra" gösterilir. */
export function buildPenaltyMessage(player: PlayerLite, points: number, banUntil: string | null, reason: string, by: string) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle("⚠️ ELO cezası")
    .setDescription(
      [
        `${userMention(player.discordUserId)} **${player.gameName}** — ${reason}`,
        `${points !== 0 ? `**${points} puan** (Rush: ${player.rating + Math.abs(points)} → ${player.rating})` : "Puan cezası yok"}${banUntil ? ` · kuyruk yasağı ${time(new Date(banUntil), TimestampStyles.RelativeTime)} bitene kadar` : ""}`,
        `-# Veren: ${userMention(by)}`,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return { content: userMention(player.discordUserId), embeds: [embed] };
}

export function buildResetConfirm(count: number) {
  const embed = new EmbedBuilder().setColor(UI_COLORS.warning).setTitle("ELO sezonu sıfırlansın mı?").setDescription(`**${count}** puan kaydı arşive alınır ve herkes ${START_RATING} puana döner (tüm modlar). Geri alınamaz.`).setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(ELO_IDS.resetConfirm).setLabel("Evet, sıfırla").setEmoji("🔄").setStyle(ButtonStyle.Danger));
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- /elo kartı

export interface EloProfileView {
  readonly player: PlayerLite;
  readonly ratings: ReadonlyArray<EloRating & { rank: number | null }>;
  readonly recent: ReadonlyArray<{ match: EloMatch; team: Team; delta: number | null }>;
  readonly banUntil: string | null;
  readonly today: number;
}

export function buildEloProfile(v: EloProfileView) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`⚡ ${v.player.gameName} — ELO`)
    .setDescription([`${userMention(v.player.discordUserId)}${v.banUntil ? ` · 🚫 yasak ${time(new Date(v.banUntil), TimestampStyles.RelativeTime)} bitene kadar` : ""} · bugün ${v.today}/${DAILY_MATCH_LIMIT} maç`].join("\n"))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  for (const r of v.ratings) {
    embed.addFields({
      name: MODES[r.mode].label,
      value: `**${r.rating}** ${levelBadge(r.rating)}${r.rank ? ` · #${r.rank}` : ""}\n${r.wins}G ${r.losses}M · seri ${r.streak > 0 ? `+${r.streak}` : r.streak} · en yüksek ${r.best}`,
      inline: true,
    });
  }
  if (v.recent.length > 0) {
    embed.addFields({
      name: "Son maçlar",
      value: v.recent.map((x) => `${x.match.winner === x.team ? "🟩" : "🟥"} ${MODES[x.match.mode].label} #${x.match.id} · ${TEAM_LABEL.red} ${x.match.redScore}–${x.match.blueScore} ${TEAM_LABEL.blue} · ${x.delta !== null && x.delta >= 0 ? "+" : ""}${x.delta ?? 0}`).join("\n").slice(0, 1024),
    });
  }
  return { embeds: [embed] };
}
