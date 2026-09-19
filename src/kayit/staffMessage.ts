// Yetkili kanalına düşen kayıt mesajının içeriği (embed + butonlar). Tek yerde üretilir;
// başvuru anında, onayda ve redde aynı fonksiyonlar kullanılır.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  TimestampStyles,
  time,
  userMention,
} from "discord.js";
import type { Player } from "../db/players.ts";
import { positionLabel } from "./positions.ts";

export const KAYIT_IDS = {
  apply: "kayit:apply",
  form: "kayit:form",
  approve: (playerId: number) => `kayit:approve:${playerId}`,
  reject: (playerId: number) => `kayit:reject:${playerId}`,
  rejectForm: (playerId: number) => `kayit:rejectform:${playerId}`,
} as const;

export const FORM_FIELDS = { name: "isim", id: "id", image: "resim", position: "mevki", reason: "sebep" } as const;

const COLOR_PENDING = 0xf1c40f;
const COLOR_APPROVED = 0x2ecc71;
const COLOR_REJECTED = 0xe74c3c;

export function avatarAttachmentName(player: Player): string {
  const ext = player.avatarPath.split(".").pop() ?? "png";
  return `avatar-${player.id}.${ext}`;
}

export interface DecisionInfo {
  readonly status: "approved" | "rejected";
  readonly decidedBy: string;
  readonly reason?: string;
  readonly warnings?: readonly string[];
}

export function buildStaffEmbed(player: Player, discordTag: string, decision?: DecisionInfo): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(`🪪 Kayıt Başvurusu #${player.id}`)
    .setFooter({ text: "TPL Lig Botu" })
    .setTimestamp()
    .addFields(
      { name: "Oyun içi isim", value: player.gameName, inline: true },
      { name: "Oyun ID", value: player.gameId, inline: true },
      { name: "Mevki", value: positionLabel(player.position), inline: true },
      { name: "Takma ad olacak", value: player.gameName, inline: true },
      { name: "Discord", value: `${userMention(player.discordUserId)} (${discordTag})`, inline: false },
      { name: "Başvuru", value: time(new Date(player.createdAt), TimestampStyles.ShortDateTime), inline: true },
    )
    .setImage(`attachment://${avatarAttachmentName(player)}`)
    .setColor(COLOR_PENDING);

  if (!decision) {
    embed.addFields({ name: "Durum", value: "⏳ Onay bekliyor" });
    return embed;
  }

  const when = time(new Date(), TimestampStyles.ShortDateTime);
  if (decision.status === "approved") {
    embed.setColor(COLOR_APPROVED);
    embed.addFields({ name: "Durum", value: `✅ Onaylandı — ${userMention(decision.decidedBy)} — ${when}` });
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

export function buildStaffButtons(playerId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KAYIT_IDS.approve(playerId)).setLabel("Onayla").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(KAYIT_IDS.reject(playerId)).setLabel("Reddet").setStyle(ButtonStyle.Danger),
  );
}
