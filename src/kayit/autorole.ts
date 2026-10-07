// Herkese kayıtlı oyuncu rolü (kullanıcı kararı 2026-10-07: ayrı "lige kayıt" kalktı, sunucudaki herkes lig oyuncusu rolünü alır).
// Sunucuya katılan her üyeye ve bot açılırken rolü olmayan mevcut üyelere `/ayar kayitli-rol` ile seçilen rol verilir.
// Üye listesi ve katılım olayı Discord'da "Server Members Intent" (ayrıcalıklı) ister; geliştirici panelinde kapalıysa
// bot yine normal çalışır, yalnızca bu özellik kapalı kalır (index.ts intent'i açmadan önce uygulamanın iznine bakar).

import { ApplicationFlagsBitField, Events, REST, Routes, type Guild, type GuildMember } from "discord.js";
import { getGuildSettings } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";

const REASON = "Otomatik lig oyuncusu rolü";

/** Uygulamanın geliştirici panelinde "Server Members Intent" açık mı? Sorgu başarısızsa false (bot ayrıcalıksız açılır). */
export async function membersIntentAllowed(token: string): Promise<boolean> {
  try {
    const app = (await new REST().setToken(token).get(Routes.currentApplication())) as { flags?: number };
    const flags = new ApplicationFlagsBitField(app.flags ?? 0);
    return flags.any(["GatewayGuildMembers", "GatewayGuildMembersLimited"]);
  } catch (err) {
    log.warn("Uygulama izinleri okunamadı; üye olayları kapalı başlatılıyor", { err });
    return false;
  }
}

function needsRole(member: GuildMember, roleId: string): boolean {
  return !member.user.bot && !member.roles.cache.has(roleId);
}

async function give(member: GuildMember, roleId: string): Promise<boolean> {
  try {
    await member.roles.add(roleId, REASON);
    return true;
  } catch (err) {
    log.warn("Otomatik rol verilemedi", { err, userId: member.id, roleId });
    return false;
  }
}

const syncing = new Set<string>();

/** Rolü olmayan tüm üyelere rolü verir (sırayla; Discord hız sınırını discord.js bekler). Aynı sunucuda aynı anda tek tur. */
export async function syncAllMembers(ctx: AppContext, guild: Guild): Promise<void> {
  const roleId = getGuildSettings(ctx.db, guild.id).registeredRoleId;
  if (!roleId || syncing.has(guild.id)) return;
  syncing.add(guild.id);
  try {
    const members = await guild.members.fetch();
    const todo = [...members.values()].filter((m) => needsRole(m, roleId));
    if (todo.length === 0) return;
    log.info("Otomatik rol: rolü olmayan üyeler", { guildId: guild.id, count: todo.length });
    let given = 0;
    for (const m of todo) {
      if (await give(m, roleId)) given += 1;
      else if (given === 0) break; // ilk denemede yetki yoksa (rol botun üstünde) yüzlerce boş deneme yapılmaz
    }
    log.info("Otomatik rol tamamlandı", { guildId: guild.id, given, total: todo.length });
  } catch (err) {
    log.warn("Otomatik rol turu yarıda kaldı", { err, guildId: guild.id });
  } finally {
    syncing.delete(guild.id);
  }
}

export function registerAutorole(ctx: AppContext): void {
  ctx.client.on(Events.GuildMemberAdd, (member) => {
    const roleId = getGuildSettings(ctx.db, member.guild.id).registeredRoleId;
    if (roleId && needsRole(member, roleId)) void give(member, roleId);
  });
  ctx.client.once(Events.ClientReady, (client) => {
    for (const guild of client.guilds.cache.values()) void syncAllMembers(ctx, guild);
  });
}
