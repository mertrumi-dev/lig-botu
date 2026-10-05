// Maç sonucu görünümleri: panel, formlar, kaptanın istatistik mesajı, onay kanalı kartı, sonuç kartı. Tek yerde üretilir.
// customId'ler: mac:bildir | mac:skorform:<maç> | mac:istatistik:<bildirim> | mac:oyuncu:<bildirim>:<takım>
//               mac:oyuncuform:<bildirim>:<takım> | mac:tamam:<bildirim>:<takım> | mac:onay:<bildirim>
//               mac:duzelt:<bildirim> | mac:duzeltform:<bildirim> | mac:video:<bildirim>:<takım> | mac:videoform:<bildirim>:<takım>
//               mac:geri:<bildirim> (onayı geri al — yetkili) | mac:teyit:<bildirim> | mac:yanlis:<bildirim> | mac:yanlisform:<bildirim>
//               (rakip kaptan skor teyidi) | mac:tekrar:<bildirim> (kopma: yetkili "tekrar oynatılsın")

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
import type { Interruption, MatchReport, ReportTeamState, StatRow } from "../db/reports.ts";
import { ITIRAZ_IDS } from "./dispute.ts";
import type { RosterEntry } from "../db/teams.ts";
import type { TeamRef } from "../discord/captain.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { SCREENSHOTS_REQUIRED, VIDEOS_MAX, ownGoals } from "./validation.ts";

export const MAC_IDS = {
  report: "mac:bildir",
  scoreForm: (matchId: number) => `mac:skorform:${matchId}`,
  stats: (reportId: number) => `mac:istatistik:${reportId}`,
  addPlayer: (reportId: number, teamId: number) => `mac:oyuncu:${reportId}:${teamId}`,
  addPlayerForm: (reportId: number, teamId: number) => `mac:oyuncuform:${reportId}:${teamId}`,
  done: (reportId: number, teamId: number) => `mac:tamam:${reportId}:${teamId}`,
  addVideo: (reportId: number, teamId: number) => `mac:video:${reportId}:${teamId}`,
  addVideoForm: (reportId: number, teamId: number) => `mac:videoform:${reportId}:${teamId}`,
  approve: (reportId: number) => `mac:onay:${reportId}`,
  fix: (reportId: number) => `mac:duzelt:${reportId}`,
  fixForm: (reportId: number) => `mac:duzeltform:${reportId}`,
  revoke: (reportId: number) => `mac:geri:${reportId}`,
  confirm: (reportId: number) => `mac:teyit:${reportId}`,
  wrong: (reportId: number) => `mac:yanlis:${reportId}`,
  wrongForm: (reportId: number) => `mac:yanlisform:${reportId}`,
  replay: (reportId: number) => `mac:tekrar:${reportId}`,
} as const;

export const MAC_FIELDS = { score: "skor", screenshots: "goruntu", videos: "video", player: "oyuncu", goals: "gol", assists: "asist", cs: "cs", interruption: "kopma" } as const;

export const INTERRUPTION_LABEL: Record<Interruption, string> = {
  none: "Kesintisiz oynandı",
  replayed: "Kopma oldu, yeni odada devam edildi (goller korundu)",
  unfinished: "Kopma oldu, maç tamamlanamadı",
};
/** Kopma kuralı (kullanıcı kararı 2026-09-20). */
export const INTERRUPTION_RULE = "Kopma kuralı: ilk 2 dakikada ve 0-0'da kopma → maç baştan; sonrasında kalan süre yeni odada oynanır, goller korunur. Odayı bilerek terk eden hükmen kaybeder. Tamamlanamayan maçta yetkili 'tekrar oynatılsın' diyebilir (erteleme hakkı düşmez).";

const FOOTER = "TYL Lig Botu";
export const DEADLINE_TEXT = "Sonuç ve istatistikler o gün **01:59**'a kadar girilmeli; girilmeyen maç 0-0 biter.";

export type { TeamRef };

// ---------------------------------------------------------------- Panel ve butonlar

export function buildMatchPanel(): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle("⚽ Maç Sonucu Bildir")
    .setDescription(
      [
        "Maç bitince **kaptanlardan biri** butona basar; bot o haftaki maçını bulur.",
        "",
        "1️⃣ Skor + iki yarının ekran görüntüsü + kopma durumu — tek form",
        "2️⃣ Takımının oyuncu istatistikleri (gol / asist / CS) — istediğin kadar oyuncu, isteğe bağlı; KK videosu isteğe bağlı",
        "3️⃣ Rakip kaptan onay kanalından skoru teyit eder (Skoru Onayla / Skor Yanlış) ve kendi istatistiklerini girer; yetkili onaylar",
        "4️⃣ Onaylı sonuca haftası kapanana kadar kanıtla **İtiraz Et** açılabilir; yetkili karar verir",
        "",
        DEADLINE_TEXT,
        INTERRUPTION_RULE,
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  return { embeds: [embed], components: [reportButtonRow()] };
}

export function reportButtonRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MAC_IDS.report).setLabel("Maç Sonucu Bildir").setEmoji("📝").setStyle(ButtonStyle.Success),
  );
}

// ---------------------------------------------------------------- Formlar

export function buildScoreModal(matchId: number, home: TeamRef, away: TeamRef): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MAC_IDS.scoreForm(matchId))
    .setTitle(`${home.name} - ${away.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Skor")
        .setDescription(`${home.name} - ${away.name} (ev sahibi - deplasman). Örnek: 5-2`.slice(0, 100))
        .setTextInputComponent(
          new TextInputBuilder().setCustomId(MAC_FIELDS.score).setStyle(TextInputStyle.Short).setPlaceholder("5-2").setMinLength(3).setMaxLength(7).setRequired(true),
        ),
      new LabelBuilder()
        .setLabel("İlk yarı ve ikinci yarı ekran görüntüleri")
        .setDescription("İki yarının da görüntüsü zorunlu (2 dosya). Elinde yoksa oyundaki maç geçmişinden al.")
        .setFileUploadComponent(
          // Discord'da zorunlu değil: dosya alanını göstermeyen eski Discord uygulamalarında zorunlu alan formu "Bir hata oluştu"
          // diye takıyordu (kayıtta 2026-10-04 yaşandı). İki görüntü zorunluluğunu bot denetler.
          new FileUploadBuilder().setCustomId(MAC_FIELDS.screenshots).setMinValues(0).setMaxValues(SCREENSHOTS_REQUIRED).setRequired(false),
        ),
      new LabelBuilder()
        .setLabel("Kopma oldu mu?")
        .setDescription("Bağlantı kopması / oda değişimi varsa belirt; yetkili görür.")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(MAC_FIELDS.interruption)
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions((Object.keys(INTERRUPTION_LABEL) as Interruption[]).map((k) => new StringSelectMenuOptionBuilder().setValue(k).setLabel(INTERRUPTION_LABEL[k]))),
        ),
    );
}

/** Rakip kaptan "Skor Yanlış": kendi gördüğü skoru girer. */
export function buildWrongScoreModal(report: MatchReport, home: TeamRef, away: TeamRef): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MAC_IDS.wrongForm(report.id))
    .setTitle("Skor Yanlış — Doğru Skor")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Sence doğru skor")
        .setDescription(`${home.name} - ${away.name} (ev sahibi - deplasman). Bildirilen: ${report.homeScore}-${report.awayScore}`.slice(0, 100))
        .setTextInputComponent(
          new TextInputBuilder().setCustomId(MAC_FIELDS.score).setStyle(TextInputStyle.Short).setPlaceholder("5-2").setMinLength(3).setMaxLength(7).setRequired(true),
        ),
    );
}

/** KK videoları ayrı ve isteğe bağlı bir adım: yalnızca isteyen kaptan açar. */
export function buildVideoModal(reportId: number, team: TeamRef): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MAC_IDS.addVideoForm(reportId, team.id))
    .setTitle(`KK Videosu — ${team.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("KK sayılan gol videoları")
        .setDescription(`Kendi kalesine sayılan goller için video (en fazla ${VIDEOS_MAX}; MP4/MOV/WEBM).`)
        // Discord'da zorunlu değil (eski uygulamalar dosya alanını göstermiyor); en az bir video şartını bot denetler.
        .setFileUploadComponent(new FileUploadBuilder().setCustomId(MAC_FIELDS.videos).setMinValues(0).setMaxValues(VIDEOS_MAX).setRequired(false)),
    );
}

export function buildStatModal(reportId: number, team: TeamRef, roster: readonly RosterEntry[]): ModalBuilder {
  const select = new StringSelectMenuBuilder()
    .setCustomId(MAC_FIELDS.player)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      roster.slice(0, 25).map((m) =>
        new StringSelectMenuOptionBuilder()
          .setValue(String(m.playerId))
          .setLabel(`${m.gameName}${m.gameId}`.slice(0, 100))
          .setDescription(m.role === "player" ? "Oyuncu" : `${m.role.toUpperCase()} Kaptan`),
      ),
    );
  const num = (id: string, placeholder: string) =>
    new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setPlaceholder(placeholder).setMaxLength(2).setRequired(false);
  return new ModalBuilder()
    .setCustomId(MAC_IDS.addPlayerForm(reportId, team.id))
    .setTitle(`İstatistik — ${team.name}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Oyuncu").setDescription("Yalnızca kendi kadron listelenir.").setStringSelectMenuComponent(select),
      new LabelBuilder().setLabel("Gol").setTextInputComponent(num(MAC_FIELDS.goals, "0")),
      new LabelBuilder().setLabel("Asist").setTextInputComponent(num(MAC_FIELDS.assists, "0")),
      new LabelBuilder().setLabel("CS (clean sheet)").setTextInputComponent(num(MAC_FIELDS.cs, "0")),
    );
}

export function buildFixScoreModal(report: MatchReport, home: TeamRef, away: TeamRef): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MAC_IDS.fixForm(report.id))
    .setTitle("Skoru Düzelt")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Skor")
        .setDescription(`${home.name} - ${away.name}`.slice(0, 100))
        .setTextInputComponent(
          new TextInputBuilder().setCustomId(MAC_FIELDS.score).setStyle(TextInputStyle.Short).setValue(`${report.homeScore}-${report.awayScore}`).setMinLength(3).setMaxLength(7).setRequired(true),
        ),
    );
}

// ---------------------------------------------------------------- İstatistik özetleri

function statLine(s: StatRow): string {
  const parts: string[] = [];
  if (s.goals > 0) parts.push(`${s.goals} gol`);
  if (s.assists > 0) parts.push(`${s.assists} asist`);
  if (s.cleanSheets > 0) parts.push(`${s.cleanSheets} CS`);
  return `• **${s.gameName}** — ${parts.join(", ")}`;
}

/** Bir takımın istatistik bloğu: satırlar + KK + durum. */
export function teamStatsBlock(teamScore: number, stats: readonly StatRow[], state: ReportTeamState | undefined): string {
  const lines = stats.map(statLine);
  const goalsEntered = stats.reduce((a, s) => a + s.goals, 0);
  const kk = ownGoals(teamScore, goalsEntered);
  if (goalsEntered > teamScore) lines.push(`⚠️ Girilen gol (${goalsEntered}) skoru (${teamScore}) aşıyor`);
  else if (kk > 0) lines.push(`• **KK** — ${kk} gol (rakibin kendi kalesine)`);
  if (lines.length === 0) lines.push(state?.submittedAt ? "— istatistik girilmedi" : "⏳ bekleniyor");
  else if (!state?.submittedAt) lines.push("⏳ kaptan henüz *Tamam* demedi");
  return lines.join("\n").slice(0, 1024);
}

/** Kaptana özel istatistik mesajı (Oyuncu Ekle / Tamam). */
export function buildCaptainStatsMessage(report: MatchReport, team: TeamRef, opponentName: string, stats: readonly StatRow[], state: ReportTeamState | undefined) {
  const isHome = team.id === report.homeTeamId;
  const teamScore = isHome ? report.homeScore : report.awayScore;
  const oppScore = isHome ? report.awayScore : report.homeScore;
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`📊 ${team.name} istatistikleri`)
    .setDescription(`**${team.name} ${teamScore} - ${oppScore} ${opponentName}**\n\nOyuncu başına gol / asist / CS gir. Aynı oyuncuyu tekrar girersen üzerine yazılır; hepsini 0 girersen satır silinir.\n${DEADLINE_TEXT}`)
    .addFields({ name: "Girilenler", value: teamStatsBlock(teamScore, stats, state) })
    .setFooter({ text: FOOTER });
  const done = Boolean(state?.submittedAt);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MAC_IDS.addPlayer(report.id, team.id)).setLabel("Oyuncu Ekle").setEmoji("➕").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(MAC_IDS.addVideo(report.id, team.id)).setLabel("KK Videosu Ekle").setEmoji("🎥").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(MAC_IDS.done(report.id, team.id)).setLabel(done ? "Tamam (gönderildi)" : "İstatistiklerim Tamam").setEmoji("✅").setStyle(ButtonStyle.Success).setDisabled(done),
  );
  return { embeds: [embed], components: [row] };
}

// ---------------------------------------------------------------- Onay kanalı kartı

export interface ReviewView {
  readonly leagueName: string;
  readonly report: MatchReport;
  readonly home: TeamRef;
  readonly away: TeamRef;
  readonly stats: readonly StatRow[];
  readonly teamStates: readonly ReportTeamState[];
  readonly mediaNames: { screenshots: readonly string[]; videos: readonly string[] };
  readonly decidedBy?: string;
  /** Açık itiraz varsa ID'si */
  readonly openDisputeId?: number;
  /** Onaylı sonuca hâlâ itiraz açılabilir mi (haftası kapanmadı) */
  readonly canDispute?: boolean;
}

export function buildReviewEmbed(v: ReviewView): EmbedBuilder {
  const { report } = v;
  const approved = report.status === "approved";
  const homeState = v.teamStates.find((t) => t.teamId === v.home.id);
  const awayState = v.teamStates.find((t) => t.teamId === v.away.id);
  const opponent = report.reporterTeamId === v.home.id ? v.away : v.home;
  const confirmLine =
    report.opponentConfirm === "confirmed"
      ? `✅ Rakip teyidi: **${opponent.name}** skoru onayladı`
      : report.opponentConfirm === "disputed"
        ? `❌ Rakip teyidi: **${opponent.name}** farklı skor bildirdi: **${report.disputedHomeScore}-${report.disputedAwayScore}** — yetkili kanıtlara bakıp Skoru Düzelt ile karar verir`
        : `⏳ Rakip teyidi bekleniyor (**${opponent.name}** kaptanları: Skoru Onayla / Skor Yanlış)`;
  const interruptionLine = report.interruption === "none" ? null : `⚡ Kopma: ${INTERRUPTION_LABEL[report.interruption]}${report.interruption === "unfinished" && !approved ? " — yetkili **Tekrar Oynatılsın** diyebilir" : ""}`;
  const embed = new EmbedBuilder()
    .setColor(approved ? UI_COLORS.success : UI_COLORS.warning)
    .setTitle(`⚽ ${v.home.name} ${report.homeScore} - ${report.awayScore} ${v.away.name}`)
    .setDescription(
      [
        `**${v.leagueName}** · ${report.round}. Hafta · bildiren: ${userMention(report.reportedBy)}`,
        approved ? `✅ **Onaylandı** — ${v.decidedBy ? userMention(v.decidedBy) : ""}` : "⏳ Yetkili onayı bekliyor",
        confirmLine,
        ...(interruptionLine ? [interruptionLine] : []),
        ...(v.openDisputeId ? [`⚖️ **İtirazlı** — itiraz #${v.openDisputeId} yetkili kararı bekliyor`] : []),
      ].join("\n"),
    )
    .addFields(
      { name: `${v.home.name} istatistikleri`, value: teamStatsBlock(report.homeScore, v.stats.filter((s) => s.teamId === v.home.id), homeState) },
      { name: `${v.away.name} istatistikleri`, value: teamStatsBlock(report.awayScore, v.stats.filter((s) => s.teamId === v.away.id), awayState) },
      {
        name: "Kanıt",
        value: `Ekran görüntüsü: ${v.mediaNames.screenshots.length}/${SCREENSHOTS_REQUIRED} · KK videosu: ${v.mediaNames.videos.length}${v.mediaNames.videos.length > 0 ? " (ekte)" : ""}`,
      },
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  return embed;
}

export function buildReviewButtons(report: MatchReport, opts: { canDispute?: boolean; openDispute?: boolean } = {}): ActionRowBuilder<ButtonBuilder>[] {
  if (report.status !== "pending") {
    // Onaylı: yetkili yanlış onayı geri alıp skoru düzeltebilir; kaptan haftası kapanana kadar itiraz açabilir.
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(MAC_IDS.revoke(report.id)).setLabel("Onayı Geri Al").setEmoji("↩️").setStyle(ButtonStyle.Danger),
    );
    if (opts.canDispute && !opts.openDispute) {
      row.addComponents(new ButtonBuilder().setCustomId(ITIRAZ_IDS.open(report.id)).setLabel("İtiraz Et").setEmoji("⚖️").setStyle(ButtonStyle.Secondary));
    }
    return [row];
  }
  const staff = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MAC_IDS.stats(report.id)).setLabel("İstatistik Gir").setEmoji("📊").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(MAC_IDS.approve(report.id)).setLabel("Onayla").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(MAC_IDS.fix(report.id)).setLabel("Skoru Düzelt").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
  );
  if (report.interruption === "unfinished") {
    staff.addComponents(new ButtonBuilder().setCustomId(MAC_IDS.replay(report.id)).setLabel("Tekrar Oynatılsın").setEmoji("🔁").setStyle(ButtonStyle.Secondary));
  }
  const opponent = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MAC_IDS.confirm(report.id)).setLabel("Skoru Onayla (rakip)").setEmoji("👍").setStyle(ButtonStyle.Success).setDisabled(report.opponentConfirm === "confirmed"),
    new ButtonBuilder().setCustomId(MAC_IDS.wrong(report.id)).setLabel("Skor Yanlış (rakip)").setEmoji("👎").setStyle(ButtonStyle.Danger),
  );
  return [staff, opponent];
}

/** Onay kanalı mesaj metni: rakip kaptanları etiketler. */
export function reviewContent(v: ReviewView): string {
  const opponent = v.report.reporterTeamId === v.home.id ? v.away : v.home;
  const mentions = opponent.captainIds.map(userMention).join(" ");
  return `${mentions ? `${mentions} ` : ""}**${opponent.name}** kaptanları: skoru **Skoru Onayla** ile teyit edin (yanlışsa **Skor Yanlış**), sonra **İstatistik Gir** ile takımınızın istatistiklerini girin. ${DEADLINE_TEXT}`.slice(0, 1900);
}
