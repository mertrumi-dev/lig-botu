// Yetki kontrolleri. Tek kural, tek yer.

import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { Database } from "../db/index.ts";
import type { GuildSettings } from "../db/settings.ts";
import { countGrants, hasGrant } from "../db/staff.ts";
import { MAIN_ADMIN, type Permission } from "../yetkili/permissions.ts";

/** Yetkili: "Sunucuyu Yönet" izni olan herkes VEYA ayarlanmış yetkili rolüne sahip olanlar. (Kayıt/takım onay-red) */
export function isStaff(member: GuildMember, settings: GuildSettings): boolean {
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return settings.staffRoleId !== null && member.roles.cache.has(settings.staffRoleId);
}

/** Ana yönetici: sunucu sahibi (her zaman) veya sahibin /ayar ana-yonetici ile eklediği kişi. Yetki dağıtır; tüm yetkilere sahiptir. */
export function isMainAdmin(member: GuildMember, db: Database): boolean {
  if (member.id === member.guild.ownerId) return true;
  return hasGrant(db, member.guild.id, member.id, MAIN_ADMIN);
}

/**
 * Ana yönetici ekleyip çıkarabilenler: sunucu sahibi ve mevcut ana yöneticiler.
 * İlk kurulum: sunucuda HİÇ ana yönetici yoksa **Yönetici** izni olan biri ilkini atayabilir (kullanıcı kararı 2026-09-26 —
 * lig sunucusunun tacı botu kuran kişide olmayabiliyor). İlk atamadan sonra bu kapı kapanır.
 */
export function canManageMainAdmins(member: GuildMember, db: Database): boolean {
  if (member.id === member.guild.ownerId) return true;
  if (hasGrant(db, member.guild.id, member.id, MAIN_ADMIN)) return true;
  return countGrants(db, member.guild.id, MAIN_ADMIN) === 0 && member.permissions.has(PermissionFlagsBits.Administrator);
}

/** Belirli bir bot yetkisi: ana yönetici her zaman; diğerleri yalnızca o yetki verilmişse. */
export function hasPermission(member: GuildMember, db: Database, permission: Permission): boolean {
  if (isMainAdmin(member, db)) return true;
  return hasGrant(db, member.guild.id, member.id, permission);
}
