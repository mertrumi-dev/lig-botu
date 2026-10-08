// Transfer görünümleri: dönem mesajı (3 buton), transfer talebi mesajı (iptal + yetkili onay/red), fesih mesajı, formlar. Veritabanına dokunmaz.
// customId'ler: transfer:et:<lig> | transfer:etform:<lig> | transfer:fesih:<lig> | transfer:fesihform:<lig> | transfer:kendi:<lig> | transfer:kendionay:<lig>
//               transfer:iptal:<transfer> | transfer:onay:<transfer> | transfer:red:<transfer>
//               transfer:zorunlu | transfer:zorunluform | transfer:zfesih | transfer:zfesihform (yetkili paneli; sezon içinde de)

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  roleMention,
  userMention,
} from "discord.js";
import type { Release, Transfer } from "../db/transfers.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { QUICK_PLACEHOLDER } from "../kayit/quick.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../takim/validation.ts";

export const TRANSFER_IDS = {
  transfer: (leagueId: number) => `transfer:et:${leagueId}`,
  transferForm: (leagueId: number) => `transfer:etform:${leagueId}`,
  release: (leagueId: number) => `transfer:fesih:${leagueId}`,
  releaseForm: (leagueId: number) => `transfer:fesihform:${leagueId}`,
  selfRelease: (leagueId: number) => `transfer:kendi:${leagueId}`,
  selfReleaseConfirm: (leagueId: number) => `transfer:kendionay:${leagueId}`,
  cancel: (transferId: number) => `transfer:iptal:${transferId}`,
  approve: (transferId: number) => `transfer:onay:${transferId}`,
  reject: (transferId: number) => `transfer:red:${transferId}`,
  forced: "transfer:zorunlu",
  forcedForm: "transfer:zorunluform",
  forcedRelease: "transfer:zfesih",
  forcedReleaseForm: "transfer:zfesihform",
} as const;

export const TRANSFER_FIELDS = { player: "oyuncu", team: "takim", reason: "sebep", identity: "kimlik" } as const;

const FOOTER = "TYL Lig Botu";

export interface PlayerRef {
  readonly discordUserId: string;
  readonly gameName: string;
  readonly gameId: string;
}
export interface TeamRefLite {
  readonly id: number;
  readonly name: string;
  readonly roleId: string | null;
}

export function playerLabel(p: PlayerRef): string {
  return `**${p.gameName}**${p.gameId} (${userMention(p.discordUserId)})`;
}

// ---------------------------------------------------------------- Transfer dönemi mesajı

export function buildWindowOpenMessage(league: { readonly id: number; readonly name: string }, teamRoleIds: readonly string[]) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.success)
    .setTitle(`🔁 ${league.name} — Transfer Dönemi Açıldı`)
    .setDescription(
      [
        "**Oyuncu Transfer Et** *(kaptanlar)*: takımsız (feshedilmiş ya da henüz takımı olmayan) kayıtlı bir oyuncuyu seç; talep buraya düşer, yetkili onaylayınca kadroya girer ve takım rolü verilir.",
        "**Oyuncu Feshle** *(kaptanlar)*: kadrondaki bir oyuncuyu serbest bırak; takım rolü alınır, fesih kanalına düşer.",
        "**Kendini Feshle** *(oyuncular)*: takımından ayrıl; takım rolü alınır, fesih kanalına düşer. Kaptanlar kendini feshedemez.",
        "",
        `Kadro en fazla ${TEAM_SIZE_MAX} kişi (bekleyen transferler dahil). Takımı olan oyuncu transfer edilemez; önce feshedilmeli.`,
        "-# Dönem kapanmadan tüm transfer talepleri onaylanmış ya da reddedilmiş olmalıdır.",
      ].join("\n"),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TRANSFER_IDS.transfer(league.id)).setLabel("Oyuncu Transfer Et").setEmoji("📥").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(TRANSFER_IDS.release(league.id)).setLabel("Oyuncu Feshle").setEmoji("📤").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(TRANSFER_IDS.selfRelease(league.id)).setLabel("Kendini Feshle").setEmoji("🚪").setStyle(ButtonStyle.Secondary),
  );
  return { content: teamRoleIds.map(roleMention).join(" "), embeds: [embed], components: [row] };
}

/** Dönem kapanınca açılış mesajı düzenlenir: butonlar kalkar. */
export function buildWindowClosedEdit(leagueName: string) {
  const embed = new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle(`🔒 ${leagueName} — Transfer Dönemi Kapandı`).setDescription("Bu dönem kapandı; butonlar devre dışı.").setFooter({ text: FOOTER }).setTimestamp();
  return { content: "", embeds: [embed], components: [] };
}

export function buildWindowClosedMessage(leagueName: string, teamRoleIds: readonly string[]) {
  const embed = new EmbedBuilder().setColor(UI_COLORS.neutral).setTitle(`🔒 ${leagueName} — Transfer Dönemi Kapandı`).setDescription("Transfer ve fesih işlemleri kapandı. Zorunlu transfer/fesih için yetkiliye başvurun.").setFooter({ text: FOOTER }).setTimestamp();
  return { content: teamRoleIds.map(roleMention).join(" "), embeds: [embed] };
}

// ---------------------------------------------------------------- Transfer talebi mesajı

export interface TransferView {
  readonly transfer: Transfer;
  readonly player: PlayerRef;
  readonly team: TeamRefLite;
  /** Onay sonrası kadro büyüklüğü (mesajda gösterilir) */
  readonly rosterSize?: number;
}

function transferStatusLine(v: TransferView): string {
  const t = v.transfer;
  switch (t.status) {
    case "pending":
      return "⏳ **Yetkili onayı bekliyor** — kaptan **Transferi İptal Et** diyebilir.";
    case "approved":
      return t.kind === "forced"
        ? `✅ **Zorunlu transfer** — yetkili ${t.decidedBy ? userMention(t.decidedBy) : "?"}${v.rosterSize !== undefined ? ` · kadro ${v.rosterSize} kişi` : ""}`
        : `✅ **Onaylandı** — ${t.decidedBy ? userMention(t.decidedBy) : "?"}; takım rolü verildi${v.rosterSize !== undefined ? ` · kadro ${v.rosterSize} kişi` : ""}`;
    case "rejected":
      return `❌ **Reddedildi** — ${t.decidedBy ? userMention(t.decidedBy) : "?"}`;
    case "cancelled":
      return `↩️ **İptal edildi** — ${t.decidedBy ? userMention(t.decidedBy) : "?"}`;
  }
}

export function buildTransferMessage(v: TransferView) {
  const t = v.transfer;
  const color = t.status === "pending" ? UI_COLORS.warning : t.status === "approved" ? UI_COLORS.success : UI_COLORS.neutral;
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(t.kind === "forced" ? "🛠️ Zorunlu transfer" : "📥 Transfer")
    .setDescription(
      [
        `${playerLabel(v.player)}, **${v.team.name}** takımına transfer edildi.`,
        `Talep: ${userMention(t.requestedBy)}${v.team.roleId ? ` · ${roleMention(v.team.roleId)}` : ""}`,
        "",
        transferStatusLine(v),
      ].join("\n"),
    )
    .setFooter({ text: `${FOOTER} · Transfer #${t.id}` })
    .setTimestamp();
  const components: ActionRowBuilder<ButtonBuilder>[] = [];
  if (t.status === "pending") {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(TRANSFER_IDS.cancel(t.id)).setLabel("Transferi İptal Et").setEmoji("↩️").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(TRANSFER_IDS.approve(t.id)).setLabel("Onayla (yetkili)").setEmoji("✅").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(TRANSFER_IDS.reject(t.id)).setLabel("Reddet (yetkili)").setEmoji("❌").setStyle(ButtonStyle.Danger),
      ),
    );
  }
  return { content: t.status === "pending" ? userMention(v.player.discordUserId) : "", embeds: [embed], components };
}

// ---------------------------------------------------------------- Fesih mesajı

export interface ReleaseView {
  readonly release: Release;
  readonly player: PlayerRef;
  readonly team: TeamRefLite;
  /** Fesih sonrası kadro büyüklüğü */
  readonly rosterSize: number;
}

export function buildReleaseMessage(v: ReleaseView) {
  const r = v.release;
  const how =
    r.kind === "self"
      ? "kendi isteğiyle ayrıldı (fesih)"
      : r.kind === "captain"
        ? `kaptan tarafından feshedildi (${userMention(r.releasedBy)})`
        : `**zorunlu fesih** — yetkili ${userMention(r.releasedBy)}`;
  const lines = [
    `${playerLabel(v.player)}, **${v.team.name}** takımından ${how}.`,
    ...(r.reason ? [`Sebep: ${r.reason}`] : []),
    `Takım rolü alındı · kadro ${v.rosterSize} kişi${v.rosterSize < TEAM_SIZE_MIN ? ` ⚠️ (en az ${TEAM_SIZE_MIN} olmalı)` : ""}`,
  ];
  const embed = new EmbedBuilder()
    .setColor(r.kind === "forced" ? UI_COLORS.error : UI_COLORS.warning)
    .setTitle(r.kind === "forced" ? "🛠️ Zorunlu fesih" : "📤 Fesih")
    .setDescription(lines.join("\n"))
    .setFooter({ text: `${FOOTER} · Fesih #${r.id}` })
    .setTimestamp();
  return { content: userMention(v.player.discordUserId), embeds: [embed] };
}

// ---------------------------------------------------------------- Formlar

function playerSelect(): UserSelectMenuBuilder {
  return new UserSelectMenuBuilder().setCustomId(TRANSFER_FIELDS.player).setMinValues(1).setMaxValues(1);
}

/** Veritabanında olmayan oyuncu için isim + ID (ayrı kayıt adımı yok, 2026-10-07); oyuncu bu bilgiyle veritabanına girer. */
function identityLabel(): LabelBuilder {
  return new LabelBuilder()
    .setLabel("Oyuncu veritabanında yoksa: isim #ID mevki")
    .setDescription("İlk kez gelen oyuncu için zorunlu, kayıtlıysa boş bırak. Mevki isteğe bağlı (GK/DEF/OS/FW).")
    .setTextInputComponent(
      new TextInputBuilder().setCustomId(TRANSFER_FIELDS.identity).setStyle(TextInputStyle.Short).setMaxLength(60).setPlaceholder(QUICK_PLACEHOLDER).setRequired(false),
    );
}

/** Kaptan: transfer edilecek oyuncu (Discord kişi seçici; kayıtlı ve takımsız olmalı). */
export function buildTransferModal(leagueId: number, teamName: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(TRANSFER_IDS.transferForm(leagueId))
    .setTitle(`Transfer — ${teamName}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Transfer edilecek oyuncu")
        .setDescription("Takımsız (feshedilmiş ya da yeni) bir oyuncu seç. Talep yetkili onayına düşer.")
        .setUserSelectMenuComponent(playerSelect()),
      identityLabel(),
    );
}

/** Kaptan: feshedilecek oyuncu (kendi kadrosundan). */
export function buildReleaseModal(leagueId: number, teamName: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(TRANSFER_IDS.releaseForm(leagueId))
    .setTitle(`Fesih — ${teamName}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Feshedilecek oyuncu").setDescription("Kadrondaki bir oyuncu (kaptanlar feshedilemez). Takım rolü alınır, fesih kanalına düşer.").setUserSelectMenuComponent(playerSelect()),
    );
}

/** Oyuncu: kendini feshetme onayı. */
export function buildSelfReleaseConfirm(leagueId: number, teamName: string) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("Takımdan ayrılmak istediğine emin misin?")
    .setDescription(`**${teamName}** kadrosundan çıkacaksın; takım rolün alınır ve fesih kanalına yazılır. Geri dönüş ancak yeni bir transferle (yetkili onaylı) olur.`)
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TRANSFER_IDS.selfReleaseConfirm(leagueId)).setLabel("Evet, kendimi feshet").setEmoji("🚪").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

export interface TeamChoiceLite {
  readonly id: number;
  readonly name: string;
  readonly size: number;
}

/** Yetkili: zorunlu transfer — oyuncu + hedef takım (sezonun onaylı takımları, en fazla 25). */
export function buildForcedTransferModal(teams: readonly TeamChoiceLite[]): ModalBuilder {
  const teamSelect = new StringSelectMenuBuilder()
    .setCustomId(TRANSFER_FIELDS.team)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(teams.slice(0, 25).map((t) => new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100)).setDescription(`${t.size}/${TEAM_SIZE_MAX} kişi`)));
  return new ModalBuilder()
    .setCustomId(TRANSFER_IDS.forcedForm)
    .setTitle("Zorunlu Transfer (yetkili)")
    .addLabelComponents(
      new LabelBuilder().setLabel("Oyuncu").setDescription("Takımı varsa önce oradan zorunlu feshedilir (kaptanlar hariç).").setUserSelectMenuComponent(playerSelect()),
      identityLabel(),
      new LabelBuilder().setLabel("Hedef takım").setDescription("Oyuncu bu takımın kadrosuna girer; takım rolü verilir.").setStringSelectMenuComponent(teamSelect),
      new LabelBuilder()
        .setLabel("Sebep (isteğe bağlı)")
        .setTextInputComponent(new TextInputBuilder().setCustomId(TRANSFER_FIELDS.reason).setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(false)),
    );
}

/** Yetkili: zorunlu fesih — oyuncu (takımı otomatik bulunur) + sebep. */
export function buildForcedReleaseModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(TRANSFER_IDS.forcedReleaseForm)
    .setTitle("Zorunlu Fesih (yetkili)")
    .addLabelComponents(
      new LabelBuilder().setLabel("Oyuncu").setDescription("Bu sezon bir takımda olan kayıtlı oyuncu (kaptanlar feshedilemez).").setUserSelectMenuComponent(playerSelect()),
      new LabelBuilder()
        .setLabel("Sebep (isteğe bağlı)")
        .setTextInputComponent(new TextInputBuilder().setCustomId(TRANSFER_FIELDS.reason).setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(false)),
    );
}
