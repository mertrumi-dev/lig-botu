// Transfer kanalı mesajlarının görsel hali (gorsel/duyuru.ts): dönem açıldı/kapandı, transfer, fesih.
// Butonlar ve etiketler (rol / oyuncu) aynen kalır; embed yerine TYL görseli + kısa metin satırı gider.
// Görsel çizilemezse view.ts'teki eski yazılı kart gönderilir (davranış değişmez).

import { AttachmentBuilder, roleMention, userMention, type Guild, type MessageCreateOptions, type MessageEditOptions } from "discord.js";
import type { League } from "../db/leagues.ts";
import { getLeagueTeamIds } from "../db/leagues.ts";
import { findActiveByUser, findById } from "../db/players.ts";
import { getSeasonById } from "../db/seasons.ts";
import { findApplicationById, getRoster } from "../db/teams.ts";
import type { Release, Transfer } from "../db/transfers.ts";
import type { AppContext } from "../discord/types.ts";
import { renderMoveCardImage, renderTransferWindowImage, type CardPlayer, type CardTeam } from "../gorsel/duyuru.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../takim/validation.ts";
import { buildReleaseMessage, buildTransferMessage, buildWindowClosedEdit, buildWindowClosedMessage, buildWindowOpenMessage, type PlayerRef, type TeamRefLite } from "./view.ts";

export const WINDOW_RULES: readonly string[] = [
  "Oyuncu Transfer Et (kaptan): takımsız kayıtlı bir oyuncu seç · yetkili onaylayınca kadroya girer",
  "Oyuncu Feshle (kaptan) · Kendini Feshle (oyuncu): kadrodan çıkılır, takım rolü alınır",
  `Kadro en fazla ${TEAM_SIZE_MAX} kişi (bekleyenler dahil) · takımı olan oyuncu önce feshedilmeli`,
  "Dönem kapanmadan bütün transfer talepleri sonuçlanmalı",
];

function seasonNumberOf(ctx: AppContext, seasonId: number): number | null {
  return getSeasonById(ctx.db, seasonId)?.number ?? null;
}

function cardTeam(ctx: AppContext, teamId: number): CardTeam {
  const app = findApplicationById(ctx.db, teamId);
  return { name: app?.name ?? `#${teamId}`, logoPath: app?.logoPath ? uploadAbsolutePath(ctx.config.dataDir, app.logoPath) : null };
}

function cardPlayer(ctx: AppContext, playerId: number): CardPlayer {
  const p = findById(ctx.db, playerId);
  if (!p) return { name: `#${playerId}`, gameId: "", position: null, avatarPath: null };
  return { name: p.gameName, gameId: p.gameId, position: p.position, avatarPath: null }; // Kayıttaki görsel oyun içi profil ekran görüntüsüdür, fotoğraf olarak çizilmez (baş harfler).
}

/** Görselde kişi adı: kayıtlı oyuncuysa oyun içi adı, değilse sunucudaki görünen adı. */
async function personName(ctx: AppContext, guild: Guild, userId: string | null): Promise<string> {
  if (!userId) return "?";
  const p = findActiveByUser(ctx.db, guild.id, userId);
  if (p) return p.gameName;
  const m = await guild.members.fetch(userId).catch(() => null);
  return m?.displayName ?? "yetkili";
}

function file(png: Buffer, name: string): AttachmentBuilder {
  return new AttachmentBuilder(png, { name });
}

// ---------------------------------------------------------------- Dönem

async function windowImage(ctx: AppContext, league: League, open: boolean): Promise<Buffer> {
  return renderTransferWindowImage({
    leagueName: league.name,
    seasonNumber: seasonNumberOf(ctx, league.seasonId),
    open,
    maxRoster: TEAM_SIZE_MAX,
    teams: getLeagueTeamIds(ctx.db, league.id).map((id) => ({ ...cardTeam(ctx, id), rosterCount: getRoster(ctx.db, id).length })),
    rules: open ? WINDOW_RULES : [],
  });
}

export async function windowOpenPayload(ctx: AppContext, league: League, teamRoleIds: readonly string[]): Promise<MessageCreateOptions> {
  const text = buildWindowOpenMessage(league, teamRoleIds);
  try {
    const png = await windowImage(ctx, league, true);
    return { content: [teamRoleIds.map(roleMention).join(" "), `🔁 **${league.name} — Transfer Dönemi Açıldı**`].filter(Boolean).join("\n"), files: [file(png, "transfer-donemi.png")], components: text.components };
  } catch (err) {
    log.error("Transfer dönemi görseli çizilemedi; yazılı karta düşülüyor", { err, leagueId: league.id });
    return text;
  }
}

/** Açılış mesajı kapanınca: görsel "KAPANDI" haline döner, butonlar kalkar. */
export async function windowClosedEditPayload(ctx: AppContext, league: League): Promise<MessageEditOptions> {
  try {
    const png = await windowImage(ctx, league, false);
    return { content: `🔒 **${league.name} — Transfer Dönemi Kapandı**`, embeds: [], files: [file(png, "transfer-donemi.png")], attachments: [], components: [] };
  } catch (err) {
    log.error("Transfer dönemi görseli çizilemedi; yazılı karta düşülüyor", { err, leagueId: league.id });
    return { ...buildWindowClosedEdit(league.name), attachments: [] };
  }
}

export async function windowClosedPayload(ctx: AppContext, league: League, teamRoleIds: readonly string[]): Promise<MessageCreateOptions> {
  try {
    const png = await windowImage(ctx, league, false);
    return { content: [teamRoleIds.map(roleMention).join(" "), `🔒 **${league.name} — Transfer Dönemi Kapandı**`].filter(Boolean).join("\n"), files: [file(png, "transfer-donemi-kapandi.png")] };
  } catch (err) {
    log.error("Transfer dönemi görseli çizilemedi; yazılı karta düşülüyor", { err, leagueId: league.id });
    return buildWindowClosedMessage(league.name, teamRoleIds);
  }
}

// ---------------------------------------------------------------- Transfer / fesih

const TRANSFER_STATUS = {
  pending: { text: "Yetkili onayı bekliyor", tone: "pending" },
  approved: { text: "Onaylandı", tone: "ok" },
  rejected: { text: "Reddedildi", tone: "bad" },
  cancelled: { text: "İptal edildi", tone: "off" },
} as const;

/** Transfer mesajı (yeni gönderim ve düzenleme için aynı içerik). */
export async function transferPayload(ctx: AppContext, guild: Guild, league: League | null, t: Transfer, player: PlayerRef, team: TeamRefLite, rosterSize?: number): Promise<MessageCreateOptions> {
  const text = buildTransferMessage({ transfer: t, player, team, ...(rosterSize !== undefined ? { rosterSize } : {}) });
  try {
    const forced = t.kind === "forced";
    const status = forced && t.status === "approved" ? { text: "Zorunlu transfer", tone: "ok" as const } : TRANSFER_STATUS[t.status];
    const lines = [
      forced ? `Yetkili: ${await personName(ctx, guild, t.decidedBy ?? t.requestedBy)}` : `Talep: ${await personName(ctx, guild, t.requestedBy)}`,
      ...(!forced && t.status !== "pending" ? [`Karar: ${await personName(ctx, guild, t.decidedBy)}`] : []),
      ...(t.status === "approved" && rosterSize !== undefined ? [`Kadro ${rosterSize} kişi · takım rolü verildi`] : []),
    ];
    const png = await renderMoveCardImage({
      leagueName: league?.name ?? null,
      seasonNumber: seasonNumberOf(ctx, t.seasonId),
      title: forced ? "ZORUNLU TRANSFER" : "TRANSFER",
      direction: "in",
      player: cardPlayer(ctx, t.playerId),
      team: cardTeam(ctx, t.teamId),
      status,
      lines,
      tag: `TRANSFER #${t.id}`,
    });
    const line = `📥 **${player.gameName}** → **${team.name}** · ${status.text}`;
    return { content: [t.status === "pending" ? userMention(player.discordUserId) : "", line].filter(Boolean).join("\n"), files: [file(png, `transfer-${t.id}.png`)], components: text.components };
  } catch (err) {
    log.error("Transfer görseli çizilemedi; yazılı karta düşülüyor", { err, transferId: t.id });
    return text;
  }
}

export async function releasePayload(ctx: AppContext, guild: Guild, league: League | null, r: Release, player: PlayerRef, team: TeamRefLite, rosterSize: number): Promise<MessageCreateOptions> {
  const text = buildReleaseMessage({ release: r, player, team, rosterSize });
  try {
    const how = r.kind === "self" ? "Kendi isteğiyle ayrıldı" : r.kind === "captain" ? `Kaptan feshetti: ${await personName(ctx, guild, r.releasedBy)}` : `Yetkili: ${await personName(ctx, guild, r.releasedBy)}`;
    const lines = [
      ...(r.reason ? [`Sebep: ${r.reason}`] : []),
      `Kadro ${rosterSize} kişi${rosterSize < TEAM_SIZE_MIN ? ` · en az ${TEAM_SIZE_MIN} olmalı` : ""} · takım rolü alındı`,
    ];
    const png = await renderMoveCardImage({
      leagueName: league?.name ?? null,
      seasonNumber: seasonNumberOf(ctx, r.seasonId),
      title: r.kind === "forced" ? "ZORUNLU FESİH" : "FESİH",
      direction: "out",
      player: cardPlayer(ctx, r.playerId),
      team: cardTeam(ctx, r.teamId),
      status: { text: r.kind === "forced" ? "Zorunlu fesih" : how, tone: r.kind === "forced" ? "bad" : "pending" },
      lines: r.kind === "forced" ? [how, ...lines] : lines,
      tag: `FESİH #${r.id}`,
    });
    const line = `📤 **${player.gameName}**, **${team.name}** takımından ayrıldı${r.kind === "forced" ? " (zorunlu fesih)" : ""}`;
    return { content: `${userMention(player.discordUserId)}\n${line}`, files: [file(png, `fesih-${r.id}.png`)] };
  } catch (err) {
    log.error("Fesih görseli çizilemedi; yazılı karta düşülüyor", { err, releaseId: r.id });
    return text;
  }
}

/** Onay anında transfer kanalına ayrı "RESMİ TRANSFER" görseli (talep kartı yerinde düzenlenir, bildirim gitmez; bu yeni mesajdır). */
export async function officialTransferPayload(ctx: AppContext, league: League | null, t: Transfer, player: PlayerRef, team: TeamRefLite, rosterSize: number): Promise<MessageCreateOptions | null> {
  try {
    const png = await renderMoveCardImage({
      leagueName: league?.name ?? null,
      seasonNumber: seasonNumberOf(ctx, t.seasonId),
      title: "RESMİ TRANSFER",
      direction: "in",
      player: cardPlayer(ctx, t.playerId),
      team: cardTeam(ctx, t.teamId),
      status: { text: `${team.name} ailesine hoş geldin`, tone: "ok" },
      lines: [`Kadro ${rosterSize}/${TEAM_SIZE_MAX}`],
      tag: `TRANSFER #${t.id}`,
    });
    return { content: `✅ **RESMİ:** ${userMention(player.discordUserId)} **${team.name}** takımına transfer oldu.`, files: [file(png, `resmi-transfer-${t.id}.png`)] };
  } catch (err) {
    // Talep kartı zaten "Onaylandı" olarak güncelleniyor; ek görsel çizilemezse atılmaz.
    log.error("Resmi transfer görseli çizilemedi", { err, transferId: t.id });
    return null;
  }
}
