// Yetki kontrolleri. Tek kural, tek yer.

import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { Database } from "../db/index.ts";
import type { GuildSettings } from "../db/settings.ts";
import { hasGrant } from "../db/staff.ts";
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

/** Belirli bir bot yetkisi: ana yönetici her zaman; diğerleri yalnızca o yetki verilmişse. */
export function hasPermission(member: GuildMember, db: Database, permission: Permission): boolean {
  if (isMainAdmin(member, db)) return true;
  return hasGrant(db, member.guild.id, member.id, permission);
}
