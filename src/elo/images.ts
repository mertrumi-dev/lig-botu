// ELO ve Ranked kanal mesajlarının görsel hali (gorsel/rekabet.ts; kullanıcı isteği 2026-09-26). Butonlar ve etiketler aynen
// kalır; embed yerine TYL görseli + kısa metin satırı gider. Görsel çizilemezse view.ts'teki eski yazılı kart gönderilir.
// Yazılı kalanlar: sonuç onay kartı (onay kartı), formlar ve yetkili paneli / sıfırlama onayı.

import { AttachmentBuilder, TimestampStyles, time, userMention, type Guild, type MessageCreateOptions, type MessageEditOptions } from "discord.js";
import { existsSync } from "node:fs";
import type { EloMatch, MatchPlayer } from "../db/elo.ts";
import { findActiveByUser } from "../db/players.ts";
import type { AppContext } from "../discord/types.ts";
import {
  renderArenaCancelledImage,
  renderArenaMatchImage,
  renderArenaProfileImage,
  renderArenaResultImage,
  renderLeaderboardImage,
  renderLobbyImage,
  renderPenaltyImage,
  renderRankedPanelImage,
  renderRushQueueImage,
} from "../gorsel/rekabet.ts";
import type { Tone } from "../gorsel/duyuru.ts";
import { upper } from "../gorsel/tyl.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import {
  CONFIRMS_TO_FINAL,
  HOST_SETUP_MIN,
  LOBBY_WAIT_MIN,
  MODES,
  QUEUE_IDLE_MS,
  RANKED_MODES,
  REPORT_AUTO_FINAL_MS,
  RUSH_GOALKEEPERS,
  RUSH_SIZE,
  SHOW_UP_MIN,
  START_RATING,
  SYSTEMS,
  SCRIM_MODE,
  durationText,
  groupLabel,
  isRated,
  systemOf,
  type EloMode,
  type EloSystem,
} from "./rating.ts";
import {
  TEAM_LABEL,
  buildCancelledMessage,
  buildLeaderboardMessage,
  buildLobbyCard,
  buildMatchCard,
  buildPenaltyMessage,
  buildProfileCard,
  buildRankedPanel,
  buildScrimPanel,
  buildResultMessage,
  buildRushQueueMessage,
  matchTitle,
  roomOf,
  screenshotName,
  type LeaderRow,
  type MatchView,
  type PartyView,
  type PlayerLite,
  type ProfileView,
} from "./view.ts";

/** Hem gönderim hem düzenleme için: düzenlemede eski ek (görsel) kaldırılır, yerine yenisi konur. */
export type PinnedPayload = MessageCreateOptions & MessageEditOptions;

function file(png: Buffer, name: string): AttachmentBuilder {
  return new AttachmentBuilder(png, { name });
}

function pinned(p: MessageCreateOptions): PinnedPayload {
  return { content: p.content ?? "", embeds: p.embeds ?? [], files: p.files ?? [], attachments: [], components: p.components ?? [] };
}

// Kayıttaki görsel oyun içi profil ekran görüntüsüdür, fotoğraf olarak çizilmez (baş harfler).
function avatarOf(_ctx: AppContext, _playerId: number): string | null {
  return null;
}

/** Görselde kişi adı: kayıtlı oyuncuysa oyun içi adı, değilse sunucudaki görünen adı. */
async function personName(ctx: AppContext, guild: Guild, userId: string): Promise<string> {
  const p = findActiveByUser(ctx.db, guild.id, userId);
  if (p) return p.gameName;
  const m = await guild.members.fetch(userId).catch(() => null);
  return m?.displayName ?? "yetkili";
}

/** "27.09 20:30" (Türkiye saati). */
export function dateTimeTR(iso: string): string {
  // parçalardan kurulur: ICU sürümüne göre ayraç "." ya da "/" olabiliyor
  const parts = new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Istanbul" }).formatToParts(new Date(iso));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("day")}.${get("month")} ${get("hour")}:${get("minute")}`;
}

function banWord(system: EloSystem): string {
  return system === "elo" ? "Kuyruğa girme yasağı" : "Eşleşme arama yasağı";
}

/** Görsel başlığı: "ELO MAÇI", "RANKED 2V2", "HAZIRLIK MAÇI". */
function modeTitle(mode: EloMode): string {
  if (mode === "rush") return "ELO MAÇI";
  return MODES[mode].scrim ? "HAZIRLIK MAÇI" : upper(MODES[mode].label);
}

// ---------------------------------------------------------------- ELO kuyruğu / Ranked paneli (sabit mesajlar)

export const RUSH_RULES: readonly string[] = [
  `Kaleci ya da Hücum olarak gir · ${RUSH_SIZE} kişi ve tam ${RUSH_GOALKEEPERS} kaleci olunca takımlar puana göre dengelenir`,
  "Mevki değiştirmek için önce sıradan çık · sıra doluyken giren kaleci en son giren hücumun yerini alır",
  `${Math.round(QUEUE_IDLE_MS / 60_000)} dk hareketsiz kalan kuyruktan düşer · maç sınırı yok · herkes ${START_RATING} puanla başlar`,
];

export async function rushQueuePayload(queue: readonly PlayerLite[]): Promise<PinnedPayload> {
  const text = buildRushQueueMessage(queue);
  try {
    const png = await renderRushQueueImage({
      players: queue.map((p) => ({ name: p.gameName, rating: p.rating, position: p.position ?? null })),
      size: RUSH_SIZE,
      goalkeepers: RUSH_GOALKEEPERS,
      rules: RUSH_RULES,
    });
    const gks = queue.filter((p) => p.position === "gk").length;
    return pinned({ content: `⚡ **ELO kuyruğu** · ${queue.length}/${RUSH_SIZE} oyuncu · kaleci ${gks}/${RUSH_GOALKEEPERS}`, files: [file(png, "elo-kuyrugu.png")], components: text.components });
  } catch (err) {
    log.error("ELO kuyruğu görseli çizilemedi; yazılı karta düşülüyor", { err });
    return pinned(text);
  }
}

export const RANKED_RULES: readonly string[] = [
  "Lobini kur, arkadaşlarını davet et, herkes kabul edince Eşleşme Ara",
  "Bot aynı moddaki en yakın puanlı lobiyle eşleştirir, maç konusu açılır · aralık bekledikçe genişler",
  `Puan ELO ile ortak (/rank) · ${RANKED_MODES.map((m) => `${MODES[m].short}: ${durationText(m)}`).join(" · ")} · 4v4 Hazırlık Maçı ayrı kanalda`,
  `Eşleşme bulununca ${SHOW_UP_MIN} dk içinde odaya gel · gelmeyene puan cezası ve/veya arama yasağı`,
];

export async function rankedPanelPayload(): Promise<PinnedPayload> {
  const text = buildRankedPanel();
  try {
    const png = await renderRankedPanelImage({
      modes: RANKED_MODES.map((m) => ({ title: `${MODES[m].teamSize}V${MODES[m].teamSize}`, sub: "Rekabetçi", scrim: false })),
      rules: RANKED_RULES,
    });
    return pinned({ content: "🎯 **Ranked** · lobini kur, eşleşme ara", files: [file(png, "ranked.png")], components: text.components });
  } catch (err) {
    log.error("Ranked paneli görseli çizilemedi; yazılı karta düşülüyor", { err });
    return pinned(text);
  }
}

export const SCRIM_RULES: readonly string[] = [
  "Takımını kur: 3 arkadaşını davet et, herkes kabul edince Eşleşme Ara",
  "Bot arayan başka bir 4v4 takımla eşleştirir; maç konusu bu kanalda açılır",
  `Puansızdır: sonuç ELO / Ranked puanını değiştirmez · ${durationText(SCRIM_MODE)} · beraberlikte altın gol`,
  `Eşleşme bulununca ${SHOW_UP_MIN} dk içinde odaya gel · gelmeyene eşleşme arama yasağı`,
];

/** Hazırlık maçı kanalındaki sabit panel: 4v4 lobi kur. */
export async function scrimPanelPayload(): Promise<PinnedPayload> {
  const text = buildScrimPanel();
  try {
    const png = await renderRankedPanelImage({ title: "HAZIRLIK MAÇI", chip: "PUANSIZ 4V4", footerLeft: "Hazırlık Maçı", modes: [{ title: "4V4", sub: "Hazırlık maçı · puansız", scrim: true }], rules: SCRIM_RULES });
    return pinned({ content: "🤝 **Hazırlık Maçı** · takımını kur, rakip ara (puansız)", files: [file(png, "hazirlik.png")], components: text.components });
  } catch (err) {
    log.error("Hazırlık maçı paneli görseli çizilemedi; yazılı karta düşülüyor", { err });
    return pinned(text);
  }
}

// ---------------------------------------------------------------- Maç kartı / sonuç / iptal

function matchRules(m: EloMatch): string[] {
  const room = roomOf(m);
  return [
    `Oda kurucu odayı ${HOST_SETUP_MIN} dk içinde ${room.name} adıyla, ${room.password} şifresiyle kurmak zorunda · kurmazsa ceza`,
    `${durationText(m.mode)} · beraberlikte altın gol · lobide en fazla ${LOBBY_WAIT_MIN} dk beklenir`,
    `${SHOW_UP_MIN} dk içinde odaya gelmeyen, maçı bırakan ya da oda adını/şifresini değiştiren ceza alır (${isRated(m.mode) ? "puan ve/veya " : ""}${systemOf(m.mode) === "elo" ? "kuyruk" : "arama"} yasağı)`,
    `Maç bitince Sonuç Bildir: skor + ekran görüntüsü · rakipten ${CONFIRMS_TO_FINAL} onay ya da ${Math.round(REPORT_AUTO_FINAL_MS / 60_000)} dk itirazsız kesinleşir`,
  ];
}

function arena(p: PlayerLite) {
  return { name: p.gameName, rating: p.rating, position: p.position ?? null };
}

/** Eşleşme bulununca maç konusuna: iki takım, host, oda adı/şifresi, kurallar + Sonuç Bildir / İptal butonları. */
export async function matchCardPayload(v: MatchView): Promise<MessageCreateOptions> {
  const text = buildMatchCard(v);
  const m = v.match;
  try {
    const png = await renderArenaMatchImage({
      title: modeTitle(m.mode),
      chip: `${upper(groupLabel(m.mode))} · MAÇ #${m.id}`,
      footerLeft: groupLabel(m.mode),
      red: v.red.map(arena),
      blue: v.blue.map(arena),
      hostName: v.host?.gameName ?? null,
      room: roomOf(m),
      rules: matchRules(m),
    });
    return { content: `${text.content}\n⚔️ **${matchTitle(m)}** · oda **${roomOf(m).name}** / şifre **${roomOf(m).password}**${v.host ? ` · oda kurucu ${userMention(v.host.discordUserId)}` : ""}`, files: [file(png, `mac-${m.id}.png`)], components: text.components };
  } catch (err) {
    log.error("Maç kartı görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: m.id });
    return text;
  }
}

function screenshotFile(ctx: AppContext, m: EloMatch): AttachmentBuilder[] {
  if (!m.screenshotPath) return [];
  const path = uploadAbsolutePath(ctx.config.dataDir, m.screenshotPath);
  return existsSync(path) ? [new AttachmentBuilder(path, { name: screenshotName(m) })] : [];
}

/** Kesin sonuç (konuya ve sistemin sonuç kanalına): skor, kazanan, oyuncu başına puan değişimi (Hazırlık Maçı: kadro) + maç ekran görüntüsü. Etiketlemez. */
export async function resultPayload(ctx: AppContext, guild: Guild, v: MatchView, players: readonly MatchPlayer[], decidedBy: string | null, auto: boolean): Promise<MessageCreateOptions> {
  const m = v.match;
  const shot = screenshotFile(ctx, m);
  try {
    if (m.redScore === null || m.blueScore === null || !m.winner) throw new Error("Maç kesinleşmemiş");
    const row = (p: PlayerLite) => {
      const mp = players.find((x) => x.playerId === p.playerId);
      return { name: p.gameName, before: mp?.ratingBefore ?? p.rating, after: mp?.ratingAfter ?? p.rating, position: p.position ?? null };
    };
    const decided = auto ? "Otomatik kesinleşti" : decidedBy ? `Kesinleştiren: ${await personName(ctx, guild, decidedBy)}` : "Kesinleşti";
    const note = isRated(m.mode) ? decided : `${decided} · puansız hazırlık maçı`;
    const png = await renderArenaResultImage({
      title: "MAÇ SONUCU",
      chip: `${upper(MODES[m.mode].short)} · MAÇ #${m.id}`,
      footerLeft: groupLabel(m.mode),
      unrated: !isRated(m.mode),
      redScore: m.redScore,
      blueScore: m.blueScore,
      winner: m.winner,
      red: v.red.map(row),
      blue: v.blue.map(row),
      note,
    });
    return { content: `🏁 **${matchTitle(m)}** · ${TEAM_LABEL.red} **${m.redScore} – ${m.blueScore}** ${TEAM_LABEL.blue} · kazanan ${TEAM_LABEL[m.winner]}`, files: [file(png, `sonuc-${m.id}.png`), ...shot] };
  } catch (err) {
    log.error("Sonuç görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: m.id });
    return { ...buildResultMessage(v, players, decidedBy, auto), files: shot };
  }
}

export async function cancelledPayload(ctx: AppContext, guild: Guild, m: EloMatch, by: string): Promise<MessageCreateOptions> {
  try {
    const png = await renderArenaCancelledImage({ title: "MAÇ İPTAL", chip: `${upper(MODES[m.mode].short)} · MAÇ #${m.id}`, footerLeft: groupLabel(m.mode), byName: await personName(ctx, guild, by) });
    return { content: `🛑 **${matchTitle(m)}** iptal edildi · puan işlenmedi`, files: [file(png, `iptal-${m.id}.png`)] };
  } catch (err) {
    log.error("İptal görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: m.id });
    return buildCancelledMessage(m, by);
  }
}

// ---------------------------------------------------------------- Liderlik tablosu

/** Puan ortak olduğundan iki sistemin liderlik mesajı da aynı tek listeyi (ilk 15) gösterir; başlık kanalın sistemine göre. */
export async function leaderboardPayload(system: EloSystem, rows: readonly LeaderRow[]): Promise<PinnedPayload> {
  const s = SYSTEMS[system];
  try {
    const png = await renderLeaderboardImage({
      title: `${upper(s.label)} LİDERLİK`,
      chip: "ORTAK PUAN · İLK 15",
      footerLeft: s.label,
      boards: [{ title: "ELO = Ranked puanı", rows: rows.map((r) => ({ name: r.gameName, rating: r.rating, wins: r.wins, losses: r.losses })) }],
      note: `ELO ve Ranked maçlarının hepsi aynı puanı değiştirir · son güncelleme ${dateTimeTR(new Date().toISOString())}`,
    });
    return pinned({ content: `${s.emoji} **${s.label} liderlik tablosu**`, files: [file(png, `${system}-liderlik.png`)] });
  } catch (err) {
    log.error("Liderlik görseli çizilemedi; yazılı karta düşülüyor", { err, system });
    return pinned(buildLeaderboardMessage(system, rows));
  }
}

// ---------------------------------------------------------------- Ceza

/** `player.rating` ceza sonrası puan; `points` negatif (düşülen). */
export async function penaltyPayload(ctx: AppContext, guild: Guild, system: EloSystem, mode: EloMode, player: PlayerLite, points: number, banUntil: string | null, reason: string, by: string): Promise<MessageCreateOptions> {
  const text = buildPenaltyMessage(system, mode, player, points, banUntil, reason, by);
  try {
    const lost = Math.abs(points);
    const modeLabel = system === "elo" ? "ELO" : MODES[mode].label;
    const png = await renderPenaltyImage({
      title: `${upper(SYSTEMS[system].label)} CEZASI`,
      footerLeft: SYSTEMS[system].label,
      player: { name: player.gameName, avatarPath: avatarOf(ctx, player.playerId) },
      modeLabel,
      points: lost,
      before: player.rating + lost,
      after: player.rating,
      ban: banUntil ? `${banWord(system)} · bitiş ${dateTimeTR(banUntil)}` : null,
      reason,
      byName: await personName(ctx, guild, by),
    });
    const banLine = banUntil ? ` · ${banWord(system).toLocaleLowerCase("tr-TR")} ${time(new Date(banUntil), TimestampStyles.RelativeTime)} bitecek` : "";
    return { content: `${userMention(player.discordUserId)}\n⚠️ **${SYSTEMS[system].label} cezası** · ${lost > 0 ? `−${lost} ${modeLabel} puanı` : "puan cezası yok"}${banLine}`, files: [file(png, "ceza.png")] };
  } catch (err) {
    log.error("Ceza görseli çizilemedi; yazılı karta düşülüyor", { err, playerId: player.playerId });
    return text;
  }
}

// ---------------------------------------------------------------- Ranked lobi kartı

function lobbyStatus(v: PartyView, ready: boolean): { text: string; tone: Tone; line: string } {
  const p = v.party;
  if (p.status === "searching") return { text: "Eşleşme aranıyor", tone: "pending", line: v.searchingRange ? `Puan aralığı ±${v.searchingRange} · bekledikçe genişler` : "Aralık bekledikçe genişler" };
  if (p.status === "matched") return { text: "Eşleşti", tone: "ok", line: "Maç konusuna bakın" };
  if (p.status === "closed") return { text: "Lobi kapandı", tone: "off", line: "" };
  if (ready) return { text: "Hazır", tone: "ok", line: "Lider Eşleşme Ara'ya basabilir" };
  return { text: "Davetlilerin kabulü bekleniyor", tone: "pending", line: "Herkes Kabul Et deyince lider Eşleşme Ara'ya basar" };
}

export async function lobbyPayload(v: PartyView): Promise<PinnedPayload> {
  const text = buildLobbyCard(v);
  const p = v.party;
  try {
    const size = MODES[p.mode].teamSize;
    const ready = v.members.length === size && v.members.every((m) => m.accepted);
    const st = lobbyStatus(v, ready);
    const png = await renderLobbyImage({
      lobbyId: p.id,
      modeLabel: MODES[p.mode].label,
      size,
      members: v.members.map((m) => ({ name: m.gameName, rating: m.rating, accepted: m.accepted, leader: m.playerId === p.leaderPlayerId })),
      status: { text: st.text, tone: st.tone },
      lines: st.line ? [st.line] : [],
      footerLeft: groupLabel(p.mode),
    });
    return pinned({ content: `${text.content}\n${isRated(p.mode) ? "🎯" : "🤝"} **Lobi #${p.id}** · ${MODES[p.mode].label} · ${st.text}`, files: [file(png, `lobi-${p.id}.png`)], components: text.components });
  } catch (err) {
    log.error("Lobi görseli çizilemedi; yazılı karta düşülüyor", { err, partyId: p.id });
    return pinned(text);
  }
}

// ---------------------------------------------------------------- /elo ve /rank

export async function profilePayload(ctx: AppContext, v: ProfileView): Promise<Pick<MessageCreateOptions, "content" | "embeds" | "files">> {
  const s = SYSTEMS[v.system];
  try {
    const png = await renderArenaProfileImage({
      title: upper(s.label),
      player: { name: v.player.gameName, avatarPath: avatarOf(ctx, v.player.playerId) },
      footerLeft: s.label,
      ban: v.banUntil ? `${banWord(v.system)} · bitiş ${dateTimeTR(v.banUntil)}` : null,
      modes: v.ratings.map((r) => ({ title: "Puan (ELO = Ranked)", rating: r.rating, matches: r.matches, wins: r.wins, losses: r.losses, streak: r.streak, best: r.best, rank: r.rank })),
      recent: v.recent.map((x) => ({
        label: `${MODES[x.match.mode].short} · Maç #${x.match.id}`,
        won: x.match.winner === x.team,
        score: `${x.match.redScore ?? "?"} – ${x.match.blueScore ?? "?"}`,
        delta: x.delta ?? 0,
      })),
    });
    return { content: `${s.emoji} **${v.player.gameName}** · ${s.label} kartı`, files: [file(png, `${v.system}-${v.player.playerId}.png`)] };
  } catch (err) {
    log.error("ELO/Ranked kartı görseli çizilemedi; yazılı karta düşülüyor", { err, playerId: v.player.playerId });
    return buildProfileCard(v);
  }
}
