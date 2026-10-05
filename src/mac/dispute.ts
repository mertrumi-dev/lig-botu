// İtiraz görünümleri: itiraz formu, onay kanalındaki itiraz thread'i kartı, yetkili karar butonları.
// customId'ler: itiraz:ac:<bildirim> | itiraz:form:<bildirim> | itiraz:red:<itiraz> | itiraz:geri:<itiraz>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  userMention,
} from "discord.js";
import type { Dispute } from "../db/disputes.ts";
import type { MatchReport } from "../db/reports.ts";
import type { TeamRef } from "../discord/captain.ts";
import { UI_COLORS } from "../discord/ui.ts";

export const ITIRAZ_IDS = {
  open: (reportId: number) => `itiraz:ac:${reportId}`,
  form: (reportId: number) => `itiraz:form:${reportId}`,
  reject: (disputeId: number) => `itiraz:red:${disputeId}`,
  revoke: (disputeId: number) => `itiraz:geri:${disputeId}`,
} as const;

export const ITIRAZ_FIELDS = { kind: "tur", description: "aciklama", evidence: "kanit" } as const;

export const DISPUTE_KINDS: Record<string, string> = {
  skor: "Skor yanlış",
  istatistik: "Oyuncu istatistiği yanlış",
  oyuncu: "Kayıtsız / cezalı / kadro dışı oyuncu oynadı",
  kopma: "Kopma / tekrar kuralına uyulmadı",
  davranis: "Davranış (hakaret, kural dışı)",
};

export const DISPUTE_EVIDENCE_MAX = 3;
export const DISPUTE_TEXT_MAX = 600;

const FOOTER = "TYL Lig Botu";

export function buildDisputeModal(report: MatchReport, home: TeamRef, away: TeamRef): ModalBuilder {
  const kind = new StringSelectMenuBuilder()
    .setCustomId(ITIRAZ_FIELDS.kind)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(Object.entries(DISPUTE_KINDS).map(([value, label]) => new StringSelectMenuOptionBuilder().setValue(value).setLabel(label)));
  return new ModalBuilder()
    .setCustomId(ITIRAZ_IDS.form(report.id))
    .setTitle(`İtiraz — ${home.name} ${report.homeScore}-${report.awayScore} ${away.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("İtiraz türü").setStringSelectMenuComponent(kind),
      new LabelBuilder()
        .setLabel("Açıklama")
        .setDescription("Ne oldu, hangi dakika, ne istiyorsun? Bot dışı (DM) anlaşmalar kanıt sayılmaz.")
        .setTextInputComponent(new TextInputBuilder().setCustomId(ITIRAZ_FIELDS.description).setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(DISPUTE_TEXT_MAX).setRequired(true)),
      new LabelBuilder()
        .setLabel("Kanıt")
        .setDescription(`Ekran görüntüsü / video (1-${DISPUTE_EVIDENCE_MAX} dosya, zorunlu).`)
        // Discord'da zorunlu değil (eski uygulamalar dosya alanını göstermiyor); dosya sayısını bot denetler.
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(ITIRAZ_FIELDS.evidence).setMinValues(0).setMaxValues(DISPUTE_EVIDENCE_MAX).setRequired(false)),
    );
}

export interface DisputeView {
  readonly dispute: Dispute;
  readonly report: MatchReport;
  readonly leagueName: string;
  readonly home: TeamRef;
  readonly away: TeamRef;
  readonly openerTeam: TeamRef;
}

export function buildDisputeEmbed(v: DisputeView): EmbedBuilder {
  const d = v.dispute;
  const color = d.status === "open" ? UI_COLORS.warning : d.status === "rejected" ? UI_COLORS.error : UI_COLORS.success;
  const status = d.status === "open" ? "⏳ Yetkili kararı bekliyor" : d.status === "rejected" ? `❌ Reddedildi — ${d.decidedBy ? userMention(d.decidedBy) : ""}` : `✅ Kabul edildi — ${d.decidedBy ? userMention(d.decidedBy) : ""}`;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(`⚖️ İtiraz #${d.id} · ${v.home.name} ${v.report.homeScore} - ${v.report.awayScore} ${v.away.name}`)
    .setDescription(
      [
        `**${v.leagueName}** · ${v.report.round}. Hafta · itiraz eden: **${v.openerTeam.name}** (${userMention(d.openedBy)})`,
        `**Tür:** ${DISPUTE_KINDS[d.kind] ?? d.kind}`,
        `**Açıklama:** ${d.description}`,
        "",
        status,
        ...(d.decision ? [`**Karar:** ${d.decision}`] : []),
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return embed;
}

export function buildDisputeButtons(d: Dispute): ActionRowBuilder<ButtonBuilder>[] {
  if (d.status !== "open") return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(ITIRAZ_IDS.revoke(d.id)).setLabel("Kabul: Onayı Geri Al").setEmoji("↩️").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(ITIRAZ_IDS.reject(d.id)).setLabel("İtirazı Reddet").setEmoji("❌").setStyle(ButtonStyle.Danger),
    ),
  ];
}

/** Thread'in ilk mesajı: iki takımın kaptanları ve yetkili rolü etiketlenir (thread'e eklenir). */
export function disputeContent(v: DisputeView, staffRoleId: string | null): string {
  const captains = [...v.home.captainIds, ...v.away.captainIds].map(userMention).join(" ");
  return `${captains}${staffRoleId ? ` <@&${staffRoleId}>` : ""} — **${v.openerTeam.name}** sonuca itiraz etti. Yetkili aşağıdan karar verir; karar kesindir.`.slice(0, 1900);
}
