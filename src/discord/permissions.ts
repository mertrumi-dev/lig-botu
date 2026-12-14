import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { Database } from "../db/index.ts";
import type { GuildSettings } from "../db/settings.ts";
import { countGrants, hasGrant } from "../db/staff.ts";
import { MAIN_ADMIN, type Permission } from "../yetkili/permissions.ts";

export function isStaff(member: GuildMember, settings: GuildSettings): boolean {
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return settings.staffRoleId !== null && member.roles.cache.has(settings.staffRoleId);
}

export function isMainAdmin(member: GuildMember, db: Database): boolean {
  if (member.id === member.guild.ownerId) return true;
  return hasGrant(db, member.guild.id, member.id, MAIN_ADMIN);
}

export function canManageMainAdmins(member: GuildMember, db: Database): boolean {
  if (member.id === member.guild.ownerId) return true;
  if (hasGrant(db, member.guild.id, member.id, MAIN_ADMIN)) return true;
  return countGrants(db, member.guild.id, MAIN_ADMIN) === 0 && member.permissions.has(PermissionFlagsBits.Administrator);
}

export function hasPermission(member: GuildMember, db: Database, permission: Permission): boolean {
  if (isMainAdmin(member, db)) return true;
  return hasGrant(db, member.guild.id, member.id, permission);
}

