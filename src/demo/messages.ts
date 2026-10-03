// Demo mesajları (kullanıcı isteği 2026-10-03: "demodan sonra demoyla ilgili mesajları silsin, kanalları temizlesin").
// Demo sürerken (hazırlandı / oynuyor / duraklatıldı) botun sunucuda attığı her kanal mesajı ve açtığı her konu `demo_messages`a
// yazılır; Temizle bunları Discord'dan siler. Kayıt tek noktadan yapılır: discord.js'in REST istemcisindeki `post` sarılır
// (kanal mesajı ve konu açma isteklerinin hepsi buradan geçer), böylece mesaj atan onlarca yere dokunmak gerekmez.
// Komutlara verilen cevaplar (etkileşim cevabı) ve DM'ler kaydedilmez. Sunucu genelindeki sabit paneller (kural kartı, ELO kuyruğu,
// Ranked paneli, liderlik tabloları) demo sırasında kurulmuş olsalar da silinmez — onlar demodan sonra da kullanılır.

import { DiscordAPIError, type Guild, type GuildTextBasedChannel } from "discord.js";
import type { Database } from "../db/index.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { addDemoMessage, demoActive, demoMessages } from "./state.ts";

const MESSAGE_ROUTE = /^\/channels\/(\d+)\/messages$/;
const THREAD_ROUTE = /^\/channels\/(\d+)(?:\/messages\/\d+)?\/threads$/;

/** Discord'un "zaten yok" hataları: Unknown Channel / Unknown Message. Silinmiş sayılır. */
const GONE_CODES = new Set([10003, 10008]);

let installed = false;

/** REST cevabından demo kaydı çıkarır (saf; test edilir). Kaydedilmeyecekse null. */
export function demoRecordFrom(route: string, data: unknown): { channelId: string; messageId: string; isThread: boolean } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { id?: unknown; channel_id?: unknown; parent_id?: unknown };
  if (typeof d.id !== "string") return null;
  const message = MESSAGE_ROUTE.exec(route);
  if (message) return { channelId: typeof d.channel_id === "string" ? d.channel_id : message[1]!, messageId: d.id, isThread: false };
  const thread = THREAD_ROUTE.exec(route);
  if (thread) return { channelId: typeof d.parent_id === "string" ? d.parent_id : thread[1]!, messageId: d.id, isThread: true };
  return null;
}

/** Açılışta bir kez: demo sürerken botun bu sunucudaki kanal mesajları / konuları kaydedilir. */
export function installDemoRecorder(ctx: AppContext): void {
  if (installed) return;
  installed = true;
  const rest = ctx.client.rest;
  const post = rest.post.bind(rest);
  rest.post = async (route, options) => {
    const data = await post(route, options);
    try {
      const guildId = ctx.config.discordGuildId;
      const record = demoRecordFrom(route, data);
      if (record && demoActive(ctx.db, guildId)) {
        // Yalnızca bu sunucunun kanalları (DM'ler ve başka sunucular hariç). Konu açılırken üst kanal önbellekte olur.
        const channel = ctx.client.channels.cache.get(record.channelId);
        if (channel && "guildId" in channel && channel.guildId === guildId) addDemoMessage(ctx.db, guildId, record.channelId, record.messageId, record.isThread);
      }
    } catch (err) {
      log.warn("Demo mesajı kaydedilemedi", { route, err });
    }
    return data;
  };
}

/** Sunucu genelindeki sabit panel mesajları (demo sırasında kurulmuş olsalar da kalır). */
export function keptPanelIds(db: Database, guildId: string): Set<string> {
  const row = db.prepare("SELECT * FROM guild_settings WHERE guild_id = ?").get(guildId) as Record<string, unknown> | undefined;
  const ids = new Set<string>();
  if (!row) return ids;
  for (const key of ["rules_message_id", "elo_queue_message_id", "ranked_message_id", "elo_leaderboard_message_id", "ranked_leaderboard_message_id"]) {
    if (typeof row[key] === "string") ids.add(row[key]);
  }
  if (typeof row.rules_message_ids === "string") {
    try {
      for (const id of JSON.parse(row.rules_message_ids) as unknown[]) if (typeof id === "string") ids.add(id);
    } catch {
      // bozuk JSON: kural kartı zaten yeniden atılınca düzelir
    }
  }
  return ids;
}

const isGone = (err: unknown) => err instanceof DiscordAPIError && typeof err.code === "number" && GONE_CODES.has(err.code);

export interface DeleteResult {
  readonly deleted: number;
  readonly failed: number;
}

/**
 * Kaydedilen demo konularını ve mesajlarını siler. Önce konular (içindeki her mesajla birlikte gider), sonra kanal mesajları
 * (kanal başına toplu silme; izin yoksa ya da 14 günden eskiyse tek tek — botun kendi mesajını silmek izin istemez).
 * Zaten silinmiş olanlar başarılı sayılır. Kanallar paralel, kanal içi sıralı (Discord hız sınırı kanal başınadır).
 */
export async function deleteDemoMessages(ctx: AppContext, guild: Guild): Promise<DeleteResult> {
  const keep = keptPanelIds(ctx.db, guild.id);
  const records = demoMessages(ctx.db, guild.id).filter((r) => !keep.has(r.messageId));
  let deleted = 0;
  let failed = 0;

  const goneThreads = new Set<string>();
  for (const t of records.filter((r) => r.isThread)) {
    const thread = await ctx.client.channels.fetch(t.messageId).catch((err: unknown) => (isGone(err) ? "gone" : null));
    if (thread === "gone") {
      goneThreads.add(t.messageId);
      deleted++;
      continue;
    }
    const ok = thread?.isThread() ? await thread.delete("Demo temizliği").then(() => true, (err: unknown) => isGone(err)) : false;
    if (ok) {
      goneThreads.add(t.messageId);
      deleted++;
    } else failed++; // konu silinemezse (izin) içindeki bot mesajları aşağıda tek tek silinir
  }

  const byChannel = new Map<string, string[]>();
  for (const m of records) {
    if (m.isThread || goneThreads.has(m.channelId)) continue;
    byChannel.set(m.channelId, [...(byChannel.get(m.channelId) ?? []), m.messageId]);
  }
  await Promise.all(
    [...byChannel].map(async ([channelId, ids]) => {
      const channel = await ctx.client.channels.fetch(channelId).catch((err: unknown) => (isGone(err) ? "gone" : null));
      if (channel === "gone") return void (deleted += ids.length);
      if (!channel || !channel.isTextBased() || channel.isDMBased()) return void (failed += ids.length);
      const text = channel as GuildTextBasedChannel;
      let rest = ids;
      // Toplu silme (en fazla 100, 14 günden yeni); Mesajları Yönet izni ister, yoksa tek tek silmeye düşülür.
      for (let i = 0; i < ids.length && ids.length > 1; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const done = await text.bulkDelete(chunk, true).then((c) => new Set(c.keys()), () => null);
        if (!done) break;
        deleted += done.size;
        rest = rest.filter((id) => !done.has(id));
      }
      for (const id of rest) {
        const ok = await text.messages.delete(id).then(() => true, (err: unknown) => isGone(err));
        if (ok) deleted++;
        else failed++;
      }
    }),
  );
  log.info("Demo mesajları silindi", { guildId: guild.id, deleted, failed, kept: keep.size });
  return { deleted, failed };
}
