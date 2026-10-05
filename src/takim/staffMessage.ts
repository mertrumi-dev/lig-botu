// Takım başvurusunun yetkili kanalındaki mesajı (embed + butonlar) ve kadro metni. Tek yerde üretilir.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  roleMention,
  time,
  userMention,
} from "discord.js";
import type { RosterEntry, TeamApplication } from "../db/teams.ts";
import { UI_COLORS } from "../discord/ui.ts";

export const TAKIM_IDS = {
  apply: "takim:apply",
  edit: "takim:edit",
  form: "takim:form",
  editForm: (appId: number) => `takim:editform:${appId}`,
  approve: (appId: number) => `takim:approve:${appId}`,
  reject: (appId: number) => `takim:reject:${appId}`,
  rejectForm: (appId: number) => `takim:rejectform:${appId}`,
} as const;

export const TAKIM_FIELDS = { name: "ad", logo: "logo", c1: "c1", c2: "c2", players: "oyuncular", reason: "sebep" } as const;

// Renkler ortak paletten: bekleyen sarı, onaylı yeşil, reddedilen kırmızı (kayıt kartıyla aynı).
const COLOR_PENDING = UI_COLORS.warning;
const COLOR_APPROVED = UI_COLORS.success;
const COLOR_REJECTED = UI_COLORS.error;

const ROLE_LABEL = { c1: "C1", c2: "C2", player: "Oyuncu" } as const;

export function logoAttachmentName(app: TeamApplication): string {
  const ext = app.logoPath.split(".").pop() ?? "png";
  return `logo-${app.id}.${ext}`;
}

export function rosterLines(roster: readonly RosterEntry[]): string {
  return roster
    .map((m) => `**${ROLE_LABEL[m.role]}** — ${userMention(m.discordUserId)} (${m.gameName}${m.gameId})`)
    .join("\n");
}

export interface TeamDecisionInfo {
  readonly status: "approved" | "rejected";
  readonly decidedBy: string;
  readonly reason?: string;
  readonly roleId?: string;
  readonly warnings?: readonly string[];
}

export function buildTeamStaffEmbed(
  app: TeamApplication,
  roster: readonly RosterEntry[],
  decision?: TeamDecisionInfo,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`🏆 Takım Başvurusu #${app.id} — ${app.name}`)
    .setFooter({ text: "TYL Lig Botu" })
    .setTimestamp()
    .addFields(
      { name: `Kadro (${roster.length} kişi)`, value: rosterLines(roster) || "-" },
      { name: "Gönderen", value: userMention(app.submittedBy), inline: true },
      { name: "Başvuru", value: time(new Date(app.createdAt), TimestampStyles.ShortDateTime), inline: true },
    )
    .setThumbnail(`attachment://${logoAttachmentName(app)}`)
    .setColor(COLOR_PENDING);

  if (!decision) {
    embed.addFields({ name: "Durum", value: "⏳ Onay bekliyor" });
    return embed;
  }

  // Kart sonradan yenilenince (kadro / ad-logo düzenleme) karar anı kayıttan gelir; karar anında henüz kayıtlı değil → şimdi.
  const when = time(app.decidedAt ? new Date(app.decidedAt) : new Date(), TimestampStyles.ShortDateTime);
  if (decision.status === "approved") {
    embed.setColor(COLOR_APPROVED);
    embed.addFields({
      name: "Durum",
      value: `✅ Onaylandı — ${userMention(decision.decidedBy)} — ${when}${decision.roleId ? `\nRol: ${roleMention(decision.roleId)}` : ""}`,
    });
  } else {
    embed.setColor(COLOR_REJECTED);
    embed.addFields({
      name: "Durum",
      value: `❌ Reddedildi — ${userMention(decision.decidedBy)} — ${when}\nSebep: ${decision.reason ?? "-"}`,
    });
  }
  if (decision.warnings && decision.warnings.length > 0) {
    embed.addFields({ name: "Uyarılar", value: decision.warnings.map((w) => `⚠️ ${w}`).join("\n") });
  }
  return embed;
}

export function buildTeamStaffButtons(appId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TAKIM_IDS.approve(appId)).setLabel("Onayla").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(TAKIM_IDS.reject(appId)).setLabel("Reddet").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
}
