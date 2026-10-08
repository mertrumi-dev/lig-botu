// Hazırlık Maçı akışının Discord'a dokunan kısmı (kullanıcı isteği 2026-10-08):
//   panel (Rakip Ara) → arama mesajı (TYL HZ rolü etiketli görsel) → ikinci arayanla eşleşme →
//   hazırlık kanalına eşleşme görseli + alt başlık, sohbet kanalına yazı, iki tarafa DM (şifre yalnızca DM'de) →
//   "Maç Bitti" (ya da süre dolunca) konu silinir. Puan / sonuç yok.
// Veritabanı kararı her zaman önce yazılır (src/db/hazirlik.ts); gönderim hataları uyarı olarak döner / loga yazılır.

import { AttachmentBuilder, ThreadAutoArchiveDuration, type Guild, type Message, type MessageCreateOptions, type MessageEditOptions } from "discord.js";
import { cancelSearch, expireSearches, findMatch, setMatchMessage, setSearchMessage, staleOpenMatches, closeMatch, startSearch, type ScrimMatch, type ScrimSearch, type StartResult } from "../db/hazirlik.ts";
import { getGuildSettings, setGuildSetting } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { renderScrimMatchImage, renderScrimSearchImage } from "../gorsel/hazirlik.ts";
import { renderRankedPanelImage } from "../gorsel/rekabet.ts";
import { log } from "../logger.ts";
import {
  MATCH_RULES,
  MATCH_TTL_HOURS,
  PANEL_RULES,
  SEARCH_RULES,
  SEARCH_TTL_MIN,
  THREAD_DELETE_MS,
  buildDmEmbed,
  buildMatchButtons,
  buildMatchEmbed,
  buildPanelButtons,
  buildPanelEmbed,
  buildSearchEmbed,
  buildStopRow,
  chatContent,
  hzRoomName,
  matchContent,
  searchContent,
  threadName,
} from "./view.ts";

type Payload = MessageCreateOptions & MessageEditOptions;

async function textChannel(guild: Guild, channelId: string | null) {
  if (!channelId) return null;
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  return ch && ch.isTextBased() && ch.isSendable() ? ch : null;
}

async function deleteMessage(guild: Guild, channelId: string | null, messageId: string | null): Promise<void> {
  if (!channelId || !messageId) return;
  const ch = await textChannel(guild, channelId);
  await ch?.messages.delete(messageId).catch(() => null);
}

/** Görselin adı ve ekli hali. */
const png = (buf: Buffer, name: string) => new AttachmentBuilder(buf, { name });

// ---------------------------------------------------------------- Panel

async function panelPayload(): Promise<Payload> {
  const components = [buildPanelButtons()];
  try {
    const buf = await renderRankedPanelImage({ title: "HAZIRLIK MAÇI", chip: "RAKİP BUL", footerLeft: "Hazırlık Maçı", modes: [{ title: "RAKİP ARA", sub: "takım adını yaz · eşleş", scrim: false }], rules: PANEL_RULES });
    return { content: "", embeds: [], files: [png(buf, "hazirlik.png")], attachments: [], components };
  } catch (err) {
    log.error("Hazırlık paneli görseli çizilemedi; yazılı karta düşülüyor", { err });
    return { content: "", embeds: [buildPanelEmbed()], files: [], attachments: [], components };
  }
}

/**
 * Hazırlık kanalındaki sabit panel: varsa düzenlenir, yoksa atılıp sabitlenir. Eski 4v4 lobi paneli (scrimMessageId) bir kez
 * silinir ki ölü butonlar kalmasın. Uyarı metni döner (null → tamam).
 */
export async function refreshHzPanel(ctx: AppContext, guild: Guild): Promise<string | null> {
  const s = getGuildSettings(ctx.db, guild.id);
  if (!s.scrimChannelId) return "Hazırlık maçı kanalı ayarlı değil (Kanal Ayarla → Hazırlık Maçı).";
  const ch = await textChannel(guild, s.scrimChannelId);
  if (!ch) return `Hazırlık maçı kanalı bulunamadı ya da bot yazamıyor (<#${s.scrimChannelId}>).`;
  if (s.scrimMessageId) {
    // boş metin = "eski panel yok" (setGuildSetting NULL yazmaz)
    await ch.messages.delete(s.scrimMessageId).catch(() => null);
    setGuildSetting(ctx.db, guild.id, "scrimMessageId", "");
  }
  const payload = await panelPayload();
  if (s.hzPanelMessageId) {
    const old = await ch.messages.fetch(s.hzPanelMessageId).catch(() => null);
    if (old && (await old.edit(payload).then(() => true).catch(() => false))) return null;
  }
  try {
    const sent = await ch.send(payload);
    setGuildSetting(ctx.db, guild.id, "hzPanelMessageId", sent.id);
    await sent.pin().catch(() => null);
    return null;
  } catch (err) {
    log.error("Hazırlık paneli atılamadı", { err });
    return `Hazırlık paneli atılamadı (<#${s.scrimChannelId}>).`;
  }
}

// ---------------------------------------------------------------- Arama

export interface SearchOutcome {
  readonly result: StartResult;
  readonly warnings: readonly string[];
}

/** Aramayı başlatır; hemen eşleşirse duyurur, eşleşmezse TYL HZ rolünü etiketleyen arama mesajını atar. HzError fırlatabilir. */
export async function beginSearch(ctx: AppContext, guild: Guild, userId: string, teamName: string): Promise<SearchOutcome> {
  const result = startSearch(ctx.db, guild.id, userId, teamName);
  if (result.kind === "matched") {
    log.info("Hazırlık maçı eşleşti", { matchId: result.match.id, host: result.match.host.id, guest: result.match.guest.id });
    return { result, warnings: await announceMatch(ctx, guild, result.match) };
  }
  log.info("Hazırlık maçı araması başladı", { searchId: result.search.id, userId });
  return { result, warnings: await postSearch(ctx, guild, result.search) };
}

async function postSearch(ctx: AppContext, guild: Guild, search: ScrimSearch): Promise<string[]> {
  const s = getGuildSettings(ctx.db, guild.id);
  const warnings: string[] = [];
  if (!s.scrimRoleId) warnings.push("TYL HZ rolü ayarlı değil (/ayar hazirlik-rol); kimse etiketlenmedi.");
  const ch = await textChannel(guild, s.scrimChannelId);
  if (!ch) return [...warnings, "Hazırlık maçı kanalına yazılamadı; aramanız yine de açık."];
  const components = [buildStopRow(search.id)];
  let payload: MessageCreateOptions;
  try {
    const buf = await renderScrimSearchImage({ teamName: search.teamName, rules: SEARCH_RULES });
    payload = { content: searchContent(search, s.scrimRoleId), files: [png(buf, "rakip-araniyor.png")], components };
  } catch (err) {
    log.error("Hazırlık arama görseli çizilemedi; yazılı karta düşülüyor", { err });
    payload = { content: searchContent(search, s.scrimRoleId), embeds: [buildSearchEmbed(search)], components };
  }
  try {
    const sent = await ch.send({ ...payload, allowedMentions: { users: [search.userId], roles: s.scrimRoleId ? [s.scrimRoleId] : [] } });
    setSearchMessage(ctx.db, search.id, sent.id);
  } catch (err) {
    log.error("Hazırlık arama mesajı atılamadı", { err, searchId: search.id });
    warnings.push("Arama mesajı kanala atılamadı; aramanız yine de açık.");
  }
  return warnings;
}

/** Aramayı durdurur ve kanaldaki arama mesajını siler. */
export async function stopSearch(ctx: AppContext, guild: Guild, searchId: number): Promise<ScrimSearch | null> {
  const s = cancelSearch(ctx.db, searchId);
  if (!s) return null;
  log.info("Hazırlık maçı araması durduruldu", { searchId });
  await deleteMessage(guild, getGuildSettings(ctx.db, guild.id).scrimChannelId, s.messageId);
  return s;
}

// ---------------------------------------------------------------- Eşleşme

/** Eşleşme duyurusu: bekleyen arama mesajı silinir, kanala görsel + alt başlık, sohbete yazı, iki tarafa DM. Uyarılar döner. */
export async function announceMatch(ctx: AppContext, guild: Guild, m: ScrimMatch): Promise<string[]> {
  const s = getGuildSettings(ctx.db, guild.id);
  const warnings: string[] = [];
  const users = [m.host.userId, m.guest.userId];
  for (const side of [m.host, m.guest]) await deleteMessage(guild, s.scrimChannelId, side.messageId);

  // 1) hazırlık kanalı: görsel + iki tarafın etiketi; alt başlık bu mesajdan açılır
  let message: Message | null = null;
  let threadId: string | null = null;
  const ch = await textChannel(guild, s.scrimChannelId);
  if (ch) {
    let payload: MessageCreateOptions;
    try {
      const buf = await renderScrimMatchImage({ matchId: m.id, hostTeam: m.host.teamName, guestTeam: m.guest.teamName, hostName: await displayName(guild, m.host.userId), guestName: await displayName(guild, m.guest.userId), roomName: hzRoomName(m.id), rules: MATCH_RULES });
      payload = { content: matchContent(m), files: [png(buf, "hazirlik-eslesme.png")] };
    } catch (err) {
      log.error("Hazırlık eşleşme görseli çizilemedi; yazılı karta düşülüyor", { err, matchId: m.id });
      payload = { content: matchContent(m), embeds: [buildMatchEmbed(m)] };
    }
    try {
      message = await ch.send({ ...payload, allowedMentions: { users } });
    } catch (err) {
      log.error("Hazırlık eşleşme mesajı atılamadı", { err, matchId: m.id });
      warnings.push("Eşleşme hazırlık kanalına yazılamadı.");
    }
    if (message) {
      try {
        const thread = await message.startThread({ name: threadName(m), autoArchiveDuration: ThreadAutoArchiveDuration.OneHour, reason: `Hazırlık maçı #${m.id}` });
        threadId = thread.id;
        for (const u of users) await thread.members.add(u).catch(() => null);
        await thread.send({ embeds: [buildMatchEmbed(m)], components: [buildMatchButtons(m.id)], allowedMentions: { users: [] } });
      } catch (err) {
        log.warn("Hazırlık maç konusu açılamadı", { err, matchId: m.id });
        warnings.push("Alt başlık açılamadı (izin); butonlar eşleşme mesajına eklendi.");
        await message.edit({ components: [buildMatchButtons(m.id)] }).catch(() => null);
      }
    }
  } else warnings.push("Hazırlık maçı kanalı ayarlı değil ya da bot yazamıyor.");
  setMatchMessage(ctx.db, m.id, message?.id ?? null, threadId);

  // 2) sohbet kanalı: yazıyla, şifresiz
  if (s.scrimChatChannelId) {
    const chat = await textChannel(guild, s.scrimChatChannelId);
    const ok = chat ? await chat.send({ content: chatContent(m, threadId), allowedMentions: { users } }).then(() => true).catch(() => false) : false;
    if (!ok) warnings.push("Sohbet kanalına yazılamadı.");
  }

  // 3) DM: şifre yalnızca burada
  for (const u of users) {
    const sent = await ctx.client.users
      .send(u, { embeds: [buildDmEmbed(m, u, threadId)] })
      .then(() => true)
      .catch(() => false);
    if (!sent) warnings.push(`<@${u}> kişisine DM gitmedi (DM kapalı olabilir); şifre konudaki **Şifreyi Göster** butonunda.`);
  }
  return warnings;
}

async function displayName(guild: Guild, userId: string): Promise<string> {
  const m = await guild.members.fetch(userId).catch(() => null);
  return m?.displayName ?? "oyuncu";
}

/** Maçı kapatır; konu arşivlenir ve kısa süre sonra silinir (eşleşme görseli kanalda kalır). */
export async function finishMatch(ctx: AppContext, guild: Guild, matchId: number, by: string): Promise<boolean> {
  if (!closeMatch(ctx.db, matchId, by)) return false;
  const m = findMatch(ctx.db, matchId);
  log.info("Hazırlık maçı kapandı", { matchId, by });
  if (m) await closeThread(ctx, guild, m);
  return true;
}

async function closeThread(ctx: AppContext, guild: Guild, m: ScrimMatch): Promise<void> {
  if (!m.threadId) {
    // konu açılamamıştı: butonlar eşleşme mesajındaydı, kaldır
    const ch = await textChannel(guild, getGuildSettings(ctx.db, guild.id).scrimChannelId);
    if (ch && m.messageId) await ch.messages.edit(m.messageId, { components: [] }).catch(() => null);
    return;
  }
  const thread = await guild.channels.fetch(m.threadId).catch(() => null);
  if (!thread?.isThread()) return;
  await thread.setArchived(true).catch(() => null);
  setTimeout(() => {
    thread.delete(`Hazırlık maçı #${m.id} bitti`).catch((err: unknown) => log.warn("Hazırlık maç konusu silinemedi", { err, matchId: m.id }));
  }, THREAD_DELETE_MS).unref();
}

/** Her dakika: süresi dolan aramalar düşer (mesajı silinir); "Maç Bitti"ye basılmamış eski maçların konusu kapanır. */
export async function runHzTicks(ctx: AppContext, guild: Guild, now = new Date()): Promise<void> {
  const channelId = getGuildSettings(ctx.db, guild.id).scrimChannelId;
  const expired = expireSearches(ctx.db, new Date(now.getTime() - SEARCH_TTL_MIN * 60_000)).filter((x) => x.guildId === guild.id);
  for (const s of expired) await deleteMessage(guild, channelId, s.messageId);
  if (expired.length > 0) log.info("Hazırlık maçı: süresi dolan aramalar düştü", { ids: expired.map((x) => x.id) });
  for (const m of staleOpenMatches(ctx.db, new Date(now.getTime() - MATCH_TTL_HOURS * 3_600_000))) {
    if (m.guildId === guild.id) await finishMatch(ctx, guild, m.id, "auto");
  }
}
