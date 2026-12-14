import { userMention, type Guild } from "discord.js";
import { log } from "../logger.ts";
import type { ResolvedMember, RosterDiff } from "./roster.ts";

export interface RoleChange {
  readonly userId: string;
  readonly roleId: string;
  readonly op: "add" | "remove";

  readonly label: string;
}

const isCaptain = (role: ResolvedMember["role"]) => role !== "player";

export function roleChangesForDiff(
  diff: Pick<RosterDiff<ResolvedMember>, "added" | "removed" | "roleChanged">,
  teamRoleId: string | null,
  captainRoleId: string | null,
): RoleChange[] {
  const changes: RoleChange[] = [];
  const team = (userId: string, op: RoleChange["op"]) => {
    if (teamRoleId) changes.push({ userId, roleId: teamRoleId, op, label: "takım rolü" });
  };
  const captain = (userId: string, op: RoleChange["op"]) => {
    if (captainRoleId) changes.push({ userId, roleId: captainRoleId, op, label: "kaptan rolü" });
  };

  for (const m of diff.removed) {
    team(m.discordUserId, "remove");
    if (isCaptain(m.role)) captain(m.discordUserId, "remove");
  }
  for (const m of diff.added) {
    team(m.discordUserId, "add");
    if (isCaptain(m.role)) captain(m.discordUserId, "add");
  }
  for (const { member, from } of diff.roleChanged) {
    if (isCaptain(from) && !isCaptain(member.role)) captain(member.discordUserId, "remove");
    if (!isCaptain(from) && isCaptain(member.role)) captain(member.discordUserId, "add");
  }
  return changes;
}

export function roleChangesForApproval(
  roster: readonly ResolvedMember[],
  teamRoleId: string | null,
  captainRoleId: string | null,
): RoleChange[] {
  return roleChangesForDiff({ added: [...roster], removed: [], roleChanged: [] }, teamRoleId, captainRoleId);
}

export async function applyRoleChanges(guild: Guild, changes: readonly RoleChange[], reason: string): Promise<string[]> {
  const warnings: string[] = [];
  const byUser = new Map<string, RoleChange[]>();
  for (const c of changes) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c]);

  for (const [userId, userChanges] of byUser) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) {
      warnings.push(`${userMention(userId)} sunucuda bulunamadı; ${userChanges.map((c) => c.label).join(" ve ")} güncellenemedi.`);
      continue;
    }
    for (const c of userChanges) {
      try {
        await member.roles[c.op](c.roleId, reason);
      } catch (err) {
        log.warn("Rol güncellenemedi", { err, userId, roleId: c.roleId, op: c.op });
        warnings.push(`${userMention(userId)} — ${c.label} ${c.op === "add" ? "verilemedi" : "alınamadı"} (rol sırası/izin).`);
      }
    }
  }
  return warnings;
}

