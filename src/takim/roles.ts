// Takım rolünün oluşturulması ve takım/kaptan rollerinin üyelere uygulanması. Onayda ve yetkili kadro düzenlemesinde aynı yol:
// önce kadro farkından rol değişiklikleri üretilir (saf), sonra Discord'a uygulanır (uyarılar döner, hata fırlatmaz).

import { GuildFeature, userMention, type Guild } from "discord.js";
import { setTeamRoleId, type TeamApplication } from "../db/teams.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";
import { uploadAbsolutePath } from "../storage/uploads.ts";
import type { ResolvedMember, RosterDiff } from "./roster.ts";

export interface RoleChange {
  readonly userId: string;
  readonly roleId: string;
  readonly op: "add" | "remove";
  /** Uyarı metninde geçen ad: "takım rolü" / "kaptan rolü" */
  readonly label: string;
}

const isCaptain = (role: ResolvedMember["role"]) => role !== "player";

/** Kadro farkından rol değişiklikleri: girene takım rolü, çıkandan alınır; kaptan rolü C1/C2'ye verilir, kaptanlıktan çıkandan alınır. */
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

/** Onay: tüm kadro "giren" sayılır. */
export function roleChangesForApproval(
  roster: readonly ResolvedMember[],
  teamRoleId: string | null,
  captainRoleId: string | null,
): RoleChange[] {
  return roleChangesForDiff({ added: [...roster], removed: [], roleChanged: [] }, teamRoleId, captainRoleId);
}

/** Rolü şu an oluşturulan takımlar: aynı takım için ikinci (eşzamanlı) deneme ikinci bir rol açmasın. */
const creatingTeamRoles = new Set<number>();

/**
 * Takım rolü: takımın kayıtlı rolü yoksa oluşturur (logo rol ikonu olur) ve veritabanına yazar; varsa dokunmaz.
 * Onayda ve onayda oluşturulamayan rolün yeniden denenmesinde (yetkili → Takım Adı / Logo) aynı yol. Sorunlar uyarı; hata dışarı çıkmaz.
 */
export async function ensureTeamRole(
  guild: Guild,
  ctx: AppContext,
  app: TeamApplication,
  reason: string,
): Promise<{ roleId: string | null; warnings: string[] }> {
  if (app.roleId) return { roleId: app.roleId, warnings: [] };
  if (creatingTeamRoles.has(app.id)) return { roleId: null, warnings: ["Takım rolü şu an oluşturuluyor; biraz sonra tekrar dene."] };
  creatingTeamRoles.add(app.id);
  const warnings: string[] = [];
  let roleId: string | null = null;
  try {
    const role = await guild.roles.create({ name: app.name, mentionable: true, reason });
    roleId = role.id;
    setTeamRoleId(ctx.db, app.id, role.id);

    // Logo → rol ikonu. Discord bunu yalnızca ROLE_ICONS özelliği olan (Boost 2+) sunucularda kabul eder.
    if (!guild.features.includes(GuildFeature.RoleIcons)) {
      warnings.push("Sunucu rol ikonlarını desteklemiyor (Boost seviye 2 gerekir); takım rolü logosuz oluşturuldu.");
    } else {
      try {
        await role.setIcon(uploadAbsolutePath(ctx.config.dataDir, app.logoPath), reason);
      } catch (err) {
        log.warn("Takım rolü ikonu ayarlanamadı", { err, appId: app.id });
        warnings.push("Takım logosu rol ikonu olarak eklenemedi (dosya biçimi/boyutu); rol logosuz kaldı.");
      }
    }
  } catch (err) {
    log.warn("Takım rolü oluşturulamadı", { err, appId: app.id });
    warnings.push(
      "Takım rolü oluşturulamadı. Botun 'Rolleri Yönet' izni var mı kontrol edin; sonra yetkili paneli → **Takım Adı / Logo** ile bu takımın formunu gönderince rol yeniden denenir.",
    );
  } finally {
    creatingTeamRoles.delete(app.id);
  }
  return { roleId, warnings };
}

/** Değişiklikleri uygular. Üye bulunamazsa / izin yoksa uyarı döner; hiçbir hata dışarı çıkmaz. */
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
