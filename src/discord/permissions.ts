// Yetki kontrolleri. Tek kural, tek yer.

import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { GuildSettings } from "../db/settings.ts";

/** Yetkili: "Sunucuyu Yönet" izni olan herkes VEYA ayarlanmış yetkili rolüne sahip olanlar. */
export function isStaff(member: GuildMember, settings: GuildSettings): boolean {
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return settings.staffRoleId !== null && member.roles.cache.has(settings.staffRoleId);
}
