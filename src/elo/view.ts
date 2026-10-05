// ELO ve Ranked görünümleri (Discord mesajları ve formlar). Veritabanına dokunmaz. İki sistem AYRIDIR: kartların altbilgisi,
// başlığı ve gittiği kanal sisteme göre seçilir; Ranked metinlerinde "ELO" denmez (puan / seviye).
// customId'ler: elo:gir:gk | elo:gir:fw | elo:cik (ELO kuyruğu)
//               elo:sonuc:<maç> | elo:sonucform:<maç> | elo:onay:<maç> | elo:itiraz:<maç> | elo:kesin:<maç>:<red|blue> | elo:iptal:<maç> (maç konusu)
//               elo:lobi:<mod> | elo:lobiform:<mod> | elo:kabul:<lobi> | elo:ayril:<lobi> | elo:ara:<lobi> | elo:durdur:<lobi> (Ranked)
//               elo:ceza:<sistem> | elo:cezaform:<sistem> | elo:kur:<sistem> | elo:sifirla:<sistem> | elo:sifirlaonay:<sistem> (yetkili paneli; sistem = elo | ranked)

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
  HOST_SETUP_MIN,
  LOBBY_WAIT_MIN,
  MODES,
  SHOW_UP_MIN,
  QUEUE_IDLE_MS,
  RANKED_MODES,
  SCRIM_MODE,
  REPORT_AUTO_FINAL_MS,
  RUSH_GOALKEEPERS,
  RUSH_SIZE,
  START_RATING,
  SYSTEMS,
  durationText,
  groupLabel,
  isRated,
  levelBadge,
  roomName,
  systemOf,
  type EloMode,
  type EloSystem,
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
  penalty: (system: EloSystem) => `elo:ceza:${system}`,
  penaltyForm: (system: EloSystem) => `elo:cezaform:${system}`,
  setup: (system: EloSystem) => `elo:kur:${system}`,
  reset: (system: EloSystem) => `elo:sifirla:${system}`,
  resetConfirm: (system: EloSystem) => `elo:sifirlaonay:${system}`,
} as const;

export const ELO_FIELDS = { redScore: "kirmizi", blueScore: "mavi", screenshot: "ss", players: "oyuncular", player: "oyuncu", mode: "mod", points: "puan", ban: "yasak", reason: "sebep" } as const;

/** Maçın odası: ad maç numarasından ("TYL #12"), şifre maça özel 3 hane (eski maçlarda yok). */
export function roomOf(m: EloMatch): { name: string; password: string } {
  return { name: roomName(m.id), password: m.roomPassword ?? "—" };
}

/** Altbilgi sisteme göre: "TYL Lig Botu · ELO" / "TYL Lig Botu · Ranked". */
/** Maça göre altbilgi: "TYL Lig Botu · Hazırlık Maçı" ya da sistemin altbilgisi. */
export function footerOfMode(mode: EloMode): string {
  return `TYL Lig Botu · ${groupLabel(mode)}`;
}

export function footerOf(system: EloSystem): string {
  return `TYL Lig Botu · ${SYSTEMS[system].label}`;
}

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

// ---------------------------------------------------------------- ELO kuyruğu

export function buildRushQueueMessage(queue: readonly PlayerLite[]) {
  const gks = queue.filter((p) => p.position === "gk").length;
  const embed = new EmbedBuilder()
    .setColor(queue.length >= RUSH_SIZE ? UI_COLORS.warning : UI_COLORS.info)
    .setTitle("⚡ TYL ELO Kuyruğu")
    .setDescription(
      [
        `**${queue.length}/${RUSH_SIZE}** oyuncu · kaleci **${gks}/${RUSH_GOALKEEPERS}**`,
        queue.length > 0 ? queue.map((p, i) => `${i + 1}. ${line(p)}`).join("\n") : "*Kuyruk boş.*",
        "",
        `Kaleci ya da Hücum olarak gir. ${RUSH_SIZE} kişi ve tam ${RUSH_GOALKEEPERS} kaleci olunca bot puana göre dengeli iki takım kurar, maç konusu açılır.`,
        "Mevki değiştirmek için önce sıradan çık. Sıra doluyken giren kaleci, en son giren hücumun yerini alır.",
        `-# ${Math.round(QUEUE_IDLE_MS / 60_000)} dk hareketsiz kalan kuyruktan düşer · maç sınırı yok · herkes ${START_RATING} puanla başlar.`,
      ].join("\n"),
    )
    .setFooter({ text: footerOf("elo") })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.joinGk).setLabel("Kuyruğa Gir — Kaleci").setEmoji("🧤").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.joinFw).setLabel("Kuyruğa Gir — Hücum").setEmoji("⚽").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(ELO_IDS.leave).setLabel("Kuyruktan Çık").setEmoji("🚪").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Maç kartı (iki sistem de kullanır; altbilgi sisteme göre)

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
  const system = systemOf(m.mode);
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
        `🏠 **Oda kurucu:** ${v.host ? userMention(v.host.discordUserId) : "—"} → odayı **${HOST_SETUP_MIN} dk** içinde **${roomOf(m).name}** adıyla, şifre **${roomOf(m).password}** ile kurmak zorunda; kurmazsa ceza alır. Başka ad/şifre koyan da ceza alır.`,
        `⏱️ ${durationText(m.mode)} · beraberlikte **altın gol** · lobide en fazla **${LOBBY_WAIT_MIN} dk** beklenir`,
        `⚠️ **${SHOW_UP_MIN} dk içinde odaya gelmeyen** ya da maçı yarıda bırakan ceza alır: ${isRated(m.mode) ? "puan ve/veya " : ""}${systemOf(m.mode) === "elo" ? "kuyruğa girme" : "eşleşme arama"} yasağı. Gelmeyeni ekran görüntüsüyle bu konuda yetkiliye bildirin.`,
        `📸 Maç bitince **Sonuç Bildir** (skor + ekran görüntüsü zorunlu); rakip takımdan ${CONFIRMS_TO_FINAL} onay ya da ${Math.round(REPORT_AUTO_FINAL_MS / 60_000)} dk itirazsız → kesinleşir.`,
      ].join("\n"),
    )
    .setFooter({ text: footerOfMode(m.mode) })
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
    .setTitle(`📸 Sonuç bildirildi — ${matchTitle(m)}`)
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
    .setFooter({ text: footerOfMode(m.mode) })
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

/** Kesinleşen sonuç: sistemin sonuç kanalına (ve konuya) — oyuncu başına değişim. */
export function buildResultMessage(v: MatchView, players: readonly MatchPlayer[], decidedBy: string | null, auto: boolean) {
  const m = v.match;
  const delta = (p: PlayerLite) => {
    const mp = players.find((x) => x.playerId === p.playerId);
    if (!isRated(m.mode)) return userMention(p.discordUserId);
    const d = mp && mp.ratingAfter !== null ? mp.ratingAfter - mp.ratingBefore : 0;
    return `${userMention(p.discordUserId)} ${mp?.ratingBefore ?? p.rating} → **${mp?.ratingAfter ?? p.rating}** (${d >= 0 ? "+" : ""}${d})`;
  };
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🏁 ${matchTitle(m)} — ${TEAM_LABEL.red} ${m.redScore ?? "?"} – ${m.blueScore ?? "?"} ${TEAM_LABEL.blue}`)
    .setDescription(
      [
        `Kazanan: **${m.winner ? TEAM_LABEL[m.winner] : "—"}**${auto ? " · otomatik kesinleşti" : decidedBy ? ` · kesinleştiren ${userMention(decidedBy)}` : ""}${isRated(m.mode) ? "" : " · puansız hazırlık maçı"}`,
        "",
        `**${TEAM_LABEL.red}**`,
        ...v.red.map(delta),
        "",
        `**${TEAM_LABEL.blue}**`,
        ...v.blue.map(delta),
      ].join("\n"),
    )
    .setFooter({ text: footerOfMode(m.mode) })
    .setTimestamp();
  if (m.screenshotPath) embed.setImage(`attachment://${screenshotName(m)}`);
  return { embeds: [embed] };
}

export function buildCancelledMessage(m: EloMatch, by: string) {
  return { embeds: [new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle(`🛑 ${matchTitle(m)} iptal edildi`).setDescription(`Puan işlenmedi. İptal eden: ${userMention(by)}`).setFooter({ text: footerOfMode(m.mode) }).setTimestamp()] };
}

// ---------------------------------------------------------------- Liderlik tabloları (sistem başına ayrı sabit mesaj)

export interface LeaderRow extends EloRating {
  readonly gameName: string;
  readonly discordUserId: string;
}

function leaderLines(rows: readonly LeaderRow[]): string {
  return rows.length > 0
    ? rows.map((r, i) => `${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`} **${r.gameName}** — **${r.rating}** ${levelBadge(r.rating)} · ${r.wins}G ${r.losses}M`).join("\n").slice(0, 1024)
    : "Henüz maç yok.";
}

/** Puan ortak olduğu için iki sistemde de tek liste (ELO ve Ranked maçlarının hepsi aynı puanı değiştirir). */
export function buildLeaderboardMessage(system: EloSystem, rows: readonly LeaderRow[]) {
  const s = SYSTEMS[system];
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`${s.emoji} ${s.label} Liderlik Tablosu`)
    .setDescription(leaderLines(rows))
    .setFooter({ text: `${footerOf(system)} · ELO ve Ranked puanı ortaktır · her sonuçta güncellenir` })
    .setTimestamp();
  return { embeds: [embed] };
}

// ---------------------------------------------------------------- Ranked lobileri

export function buildRankedPanel() {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🎯 Ranked — Rekabetçi Eşleşme")
    .setDescription(
      [
        "Lobini kur, arkadaşlarını davet et, herkes kabul edince **Eşleşme Ara**. Bot aynı moddaki en yakın puanlı lobiyle eşleştirir ve maç konusu açar.",
        "**1v1 · 2v2 · 3v3** rekabetçi eşleşmedir. **4v4 Hazırlık Maçı** puansızdır ve kendi kanalından yürür.",
        "Puan ELO ile **ortaktır**: Ranked ve ELO maçlarının hepsi aynı puanı ve seviyeyi (Lv1–Lv10) değiştirir (`/rank`).",
        `Süreler: ${RANKED_MODES.map((mode) => `${MODES[mode].short} ${durationText(mode)}`).join(" · ")} · beraberlikte altın gol.`,
        `⚠️ **Eşleşme bulununca ${SHOW_UP_MIN} dk içinde odaya gel.** Gelmeyen ya da maçı yarıda bırakan oyuncuya yetkili **puan cezası** ve/veya **eşleşme arama yasağı** verir.`,
        "-# Kayıtlı oyuncular · yasaklı giremez · günlük maç sınırı yok · eşleşme aralığı bekledikçe genişler.",
      ].join("\n"),
    )
    .setFooter({ text: footerOf("ranked") });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...RANKED_MODES.map((mode) =>
      new ButtonBuilder()
        .setCustomId(ELO_IDS.lobby(mode))
        .setLabel(`${MODES[mode].teamSize}v${MODES[mode].teamSize} Lobi Kur`)
        .setEmoji("🎯")
        .setStyle(ButtonStyle.Primary),
    ),
  );
  return { embeds: [embed], components: [row] };
}

/** Hazırlık maçı kanalındaki sabit panel (yazılı yedek): puansız 4v4 lobi. */
export function buildScrimPanel() {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("🤝 Hazırlık Maçı (4v4)")
    .setDescription(
      [
        "Takımını kur: 3 arkadaşını davet et, herkes kabul edince **Eşleşme Ara**. Bot arayan başka bir 4v4 takımla eşleştirir; maç konusu bu kanalda açılır.",
        "**Puansızdır:** sonuç ELO / Ranked puanını değiştirmez.",
        `Süre ${durationText(SCRIM_MODE)} · beraberlikte altın gol.`,
        `⚠️ **Eşleşme bulununca ${SHOW_UP_MIN} dk içinde odaya gel.** Gelmeyen ya da maçı yarıda bırakan oyuncuya yetkili **eşleşme arama yasağı** verir.`,
        "-# Kayıtlı oyuncular · yasaklı giremez.",
      ].join("\n"),
    )
    .setFooter({ text: footerOfMode(SCRIM_MODE) });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.lobby(SCRIM_MODE)).setLabel("4v4 Hazırlık Maçı Lobisi Kur").setEmoji("🤝").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

export function buildLobbyModal(mode: EloMode): ModalBuilder {
  const size = MODES[mode].teamSize;
  const modal = new ModalBuilder().setCustomId(ELO_IDS.lobbyForm(mode)).setTitle(MODES[mode].scrim ? "Hazırlık Maçı Lobisi (4v4)" : `${size}v${size} Lobi Kur`);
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
      ? `🔎 **Eşleşme aranıyor** — ort. puan ${avg}${v.searchingRange ? ` · aralık ±${v.searchingRange}` : ""} · ${p.searchingSince ? time(new Date(p.searchingSince), TimestampStyles.RelativeTime) : ""}`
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
    .setFooter({ text: footerOfMode(p.mode) })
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

// ---------------------------------------------------------------- Yetkili: ceza ve sıfırlama (sistem başına)

/** Yasak süreleri (saat). Ranked'de kısa "eşleşme arayamama" cezaları da verilebilsin diye saat bazlı. */
export const BAN_OPTIONS: ReadonlyArray<{ hours: number; label: string }> = [
  { hours: 0, label: "Yasak yok (yalnızca puan)" },
  { hours: 1, label: "1 saat" },
  { hours: 6, label: "6 saat" },
  { hours: 24, label: "1 gün" },
  { hours: 72, label: "3 gün" },
  { hours: 168, label: "7 gün" },
];

/** ELO cezası: puan + kuyruk yasağı. Ranked cezası: mod (kayıt) + puan + lobi yasağı. Puan ortak puandan düşer. En fazla 5 alan. */
export function buildPenaltyModal(system: EloSystem): ModalBuilder {
  const s = SYSTEMS[system];
  const banWord = system === "elo" ? "kuyruğa girme" : "eşleşme arama";
  const ban = new StringSelectMenuBuilder()
    .setCustomId(ELO_FIELDS.ban)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      BAN_OPTIONS.map((o) => new StringSelectMenuOptionBuilder().setValue(String(o.hours)).setLabel(o.hours === 0 ? o.label : `${o.label} ${banWord} yasağı`)),
    );
  const modal = new ModalBuilder().setCustomId(ELO_IDS.penaltyForm(system)).setTitle(`${s.label} Cezası (yetkili)`);
  modal.addLabelComponents(new LabelBuilder().setLabel("Oyuncu").setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(ELO_FIELDS.player).setMinValues(1).setMaxValues(1)));
  if (system === "ranked") {
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Mod")
        .setDescription("Cezanın hangi modda olduğu (kayıt için); yasak tüm Ranked lobilerini kapatır.")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder().setCustomId(ELO_FIELDS.mode).setMinValues(1).setMaxValues(1).addOptions(RANKED_MODES.map((m) => new StringSelectMenuOptionBuilder().setValue(m).setLabel(MODES[m].label))),
        ),
    );
  }
  modal.addLabelComponents(
    new LabelBuilder().setLabel("Puan cezası").setDescription(`Ortak puandan (ELO = Ranked) düşer; örn. 50. 0 = puan yok.`).setTextInputComponent(new TextInputBuilder().setCustomId(ELO_FIELDS.points).setStyle(TextInputStyle.Short).setValue("50").setMaxLength(4).setRequired(true)),
    new LabelBuilder().setLabel(system === "elo" ? "Kuyruk yasağı" : "Eşleşme arama yasağı").setStringSelectMenuComponent(ban),
    new LabelBuilder().setLabel("Sebep").setDescription("Örn. odaya gelmedi, maç ortasında çıktı, kaleye geçmedi, sabote etti, oda adını değiştirdi.").setTextInputComponent(new TextInputBuilder().setCustomId(ELO_FIELDS.reason).setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(true)),
  );
  return modal;
}

/** Ceza kartı (sistemin sonuç kanalına). `player.rating` ceza sonrası puan; kartta "önce → sonra" gösterilir. */
export function buildPenaltyMessage(system: EloSystem, mode: EloMode, player: PlayerLite, points: number, banUntil: string | null, reason: string, by: string) {
  const s = SYSTEMS[system];
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.error)
    .setTitle(`⚠️ ${s.label} cezası`)
    .setDescription(
      [
        `${userMention(player.discordUserId)} **${player.gameName}** — ${reason}`,
        `${points !== 0 ? `**${points} puan** (${system === "elo" ? "ELO" : MODES[mode].label}: ${player.rating + Math.abs(points)} → ${player.rating})` : "Puan cezası yok"}${banUntil ? ` · ${system === "elo" ? "kuyruğa girme" : "eşleşme arama"} yasağı ${time(new Date(banUntil), TimestampStyles.RelativeTime)} bitene kadar` : ""}`,
        `-# Veren: ${userMention(by)}`,
      ].join("\n"),
    )
    .setFooter({ text: footerOf(system) })
    .setTimestamp();
  return { content: userMention(player.discordUserId), embeds: [embed] };
}

export function buildResetConfirm(system: EloSystem, count: number) {
  const s = SYSTEMS[system];
  const scope = "ELO ve Ranked puanları (puan ortak)";
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle(`${s.label} sezonu sıfırlansın mı?`)
    .setDescription(`**${count}** puan kaydı arşive alınır ve ${scope} ${START_RATING}'e döner. Geri alınamaz.`)
    .setFooter({ text: footerOf(system) });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(ELO_IDS.resetConfirm(system)).setLabel("Evet, sıfırla").setEmoji("🔄").setStyle(ButtonStyle.Danger));
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- /elo ve /rank kartları

export interface ProfileView {
  readonly system: EloSystem;
  readonly player: PlayerLite;
  readonly ratings: ReadonlyArray<EloRating & { rank: number | null }>;
  readonly recent: ReadonlyArray<{ match: EloMatch; team: Team; delta: number | null }>;
  readonly banUntil: string | null;
  readonly today: number;
}

/** `/elo` (ELO maçları) ve `/rank` (Ranked maçları) kartı; puan ikisinde de ortak puandır. */
export function buildProfileCard(v: ProfileView) {
  const s = SYSTEMS[v.system];
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`${s.emoji} ${v.player.gameName} — ${s.label}`)
    .setDescription(`${userMention(v.player.discordUserId)}${v.banUntil ? ` · 🚫 ${s.label} yasağı ${time(new Date(v.banUntil), TimestampStyles.RelativeTime)} bitene kadar` : ""} · bugün **${v.today}** maç`)
    .setFooter({ text: footerOf(v.system) })
    .setTimestamp();
  for (const r of v.ratings) {
    embed.addFields({
      name: "Puan (ELO = Ranked)",
      value: `**${r.rating}** ${levelBadge(r.rating)}${r.rank ? ` · #${r.rank}` : ""}\n${r.wins}G ${r.losses}M · seri ${r.streak > 0 ? `+${r.streak}` : r.streak} · en yüksek ${r.best}`,
      inline: v.system === "ranked",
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

/** Lobi kartı görünmese de lobiden ayrılabilmek için tek butonluk satır (kişiye özel cevaplarda). */
export function buildLeavePartyRow(partyId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(ELO_IDS.leaveParty(partyId)).setLabel("Lobiden Ayrıl / Kapat").setEmoji("🚪").setStyle(ButtonStyle.Danger),
  );
}
