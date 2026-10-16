// 1v1 turnuva görünümleri (2026-10-09): customId'ler, formlar, butonlar, yetkili kartı, yazılı yedekler. Saf; Discord'a gönderim yok.
// Kanal mesajları görseldir (flow.ts); yazılı kalanlar: yetkili kartı, sonuç onay kartı (onay kartları yazılı kuralı), kişiye özel cevaplar.

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
  channelMention,
  userMention,
} from "discord.js";
import { NAME_MAX, type TMatch, type Tournament, type TournamentRecord, type TournamentStatus } from "../db/turnuva.ts";
import { UI_COLORS } from "../discord/ui.ts";
import { GAME_NAME_MAX, GAME_NAME_MIN } from "../kayit/validation.ts";
import { placementOf, roundLabel, type Placement } from "./bracket.ts";

export const TV_IDS = {
  panel: "tv:panel",
  create: "tv:yeni",
  createForm: "tv:yeniform",
  select: "tv:sec",
  card: (id: number) => `tv:kart:${id}`,
  setup: (id: number) => `tv:ayar:${id}`,
  setupForm: (id: number) => `tv:ayarform:${id}`,
  postPanel: (id: number) => `tv:panelat:${id}`,
  close: (id: number) => `tv:kapat:${id}`,
  reopen: (id: number) => `tv:ac:${id}`,
  draw: (id: number) => `tv:kura:${id}`,
  drawConfirm: (id: number) => `tv:kuraonay:${id}`,
  cancel: (id: number) => `tv:iptal:${id}`,
  cancelConfirm: (id: number) => `tv:iptalonay:${id}`,
  refresh: (id: number) => `tv:yenile:${id}`,
  reset: (id: number) => `tv:sifirla:${id}`,
  resetConfirm: (id: number) => `tv:sifirlaonay:${id}`,
  swap: (id: number) => `tv:degis:${id}`,
  correct: (id: number) => `tv:gduzelt:${id}`,
  correctSelect: (id: number, part: number) => `tv:gmac:${id}:${part}`,
  correctScore: (matchId: number) => `tv:gskor:${matchId}`,
  correctScoreForm: (matchId: number) => `tv:gskorform:${matchId}`,
  correctForfeit: (matchId: number, playerId: number) => `tv:ghukmen:${matchId}:${playerId}`,
  swapForm: (id: number) => `tv:degisform:${id}`,
  apply: (id: number) => `tv:basvur:${id}`,
  applyForm: (id: number) => `tv:basvurform:${id}`,
  withdraw: (id: number) => `tv:geri:${id}`,
  report: (matchId: number) => `tv:bildir:${matchId}`,
  reportForm: (matchId: number) => `tv:bildirform:${matchId}`,
  confirm: (matchId: number) => `tv:onay:${matchId}`,
  fix: (matchId: number) => `tv:duzelt:${matchId}`,
  fixForm: (matchId: number) => `tv:duzeltform:${matchId}`,
  forfeit: (matchId: number) => `tv:hukmen:${matchId}`,
  forfeitPick: (matchId: number, playerId: number) => `tv:hukmenver:${matchId}:${playerId}`,
} as const;

export const TV_FIELDS = {
  name: "ad",
  applyChannel: "basvuru",
  fixtureChannel: "fikstur",
  matchChannel: "mac",
  gameName: "isim",
  gameId: "id",
  own: "benim",
  their: "rakip",
  p1: "s1",
  p2: "s2",
  swapOut: "cikan",
  swapIn: "giren",
  swapName: "girenisim",
  swapId: "girenid",
} as const;

/** Maç kuralı (kullanıcı isteği): tek maç, 3 dakikadan 2 yarı, beraberlik yok. */
export const MATCH_FORMAT = "Tek maç · 2×3 dk · beraberlik yok (altın gol)";
const FOOTER = "TYL Lig Botu · 1v1 Turnuva";
/** Lig/kupa yönetimiyle aynı altın renk (lig yönetimi istisnası). */
const MANAGE_COLOR = 0xf1c40f;

export const STATUS_LABEL: Record<TournamentStatus, string> = {
  open: "🟢 Başvurular açık",
  closed: "🟡 Başvurular kapandı · kura bekleniyor",
  running: "⚔️ Eleme sürüyor",
  finished: "🏁 Bitti",
  cancelled: "⛔ İptal edildi",
};

export const APPLY_RULES: readonly string[] = [
  "Başvur'a bas · veritabanında yoksan oyun içi isim ve ID'ni yaz",
  "Başvurular kapanınca kura çekilir · tek eleme, oyuncu sayısına göre fikstür",
  `${MATCH_FORMAT}`,
  "Her maça alt başlık açılır · saati rakibinle yazışarak ayarla",
];

export const MATCH_RULES: readonly string[] = [
  "Saati bu alt başlıkta rakibinle yazışarak ayarlayın",
  MATCH_FORMAT,
  "Maçtan sonra Sonucu Bildir · rakip onaylayınca kesinleşir",
  "Skorda anlaşamazsanız rakip kendi skorunu bildirir, yetkili karar verir",
];

/** Maç konusunun adı: "Çeyrek Final · Ali vs Veli". */
export function threadName(roundText: string, p1: string, p2: string): string {
  return `${roundText} · ${p1} vs ${p2}`.slice(0, 100);
}

// ---------------------------------------------------------------- Yetkili

export function buildSetupModal(customId: string, t: Tournament | null): ModalBuilder {
  const channel = (id: string, label: string, description: string, current: string | null) => {
    const sel = new ChannelSelectMenuBuilder().setCustomId(id).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
    if (current) sel.setDefaultChannels(current);
    return new LabelBuilder().setLabel(label).setDescription(description).setChannelSelectMenuComponent(sel);
  };
  const name = new TextInputBuilder().setCustomId(TV_FIELDS.name).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(NAME_MAX).setPlaceholder("TYL 1v1 Kupası").setRequired(true);
  if (t) name.setValue(t.name);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(t ? "1v1 Turnuva — Ayarlar" : "Yeni 1v1 Turnuva")
    .addLabelComponents(
      new LabelBuilder().setLabel("Turnuva adı").setTextInputComponent(name),
      channel(TV_FIELDS.applyChannel, "Başvuru kanalı", "Başvur butonlu panel buraya atılır.", t?.applyChannelId ?? null),
      channel(TV_FIELDS.fixtureChannel, "Fikstür kanalı", "Tur fikstürleri, eleme ağacı ve şampiyon buraya.", t?.fixtureChannelId ?? null),
      channel(TV_FIELDS.matchChannel, "Maç kanalı", "Her maç için burada alt başlık açılır.", t?.matchChannelId ?? null),
    );
}

export function buildManager(list: readonly Tournament[], counts: ReadonlyMap<number, number>) {
  const lines = list.map((t) => `• **${t.name}** — ${STATUS_LABEL[t.status]} · ${counts.get(t.id) ?? 0} oyuncu`);
  const embed = new EmbedBuilder()
    .setColor(MANAGE_COLOR)
    .setTitle("⚔️ 1v1 Turnuvalar")
    .setDescription(
      [
        lines.length > 0 ? lines.join("\n") : "Henüz turnuva yok.",
        "",
        "**Yeni Turnuva** ile ad ve kanalları seç; başvuru paneli hemen atılır. Var olan turnuvayı aşağıdan seç.",
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const rows: Array<ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>> = [
    new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(TV_IDS.create).setLabel("Yeni Turnuva").setEmoji("➕").setStyle(ButtonStyle.Primary)),
  ];
  if (list.length > 0) {
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(TV_IDS.select)
          .setPlaceholder("Turnuva seç")
          .addOptions(list.slice(0, 25).map((t) => new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100)).setDescription(STATUS_LABEL[t.status].slice(0, 100)))),
      ),
    );
  }
  return { embeds: [embed], components: rows };
}

export interface CardState {
  readonly entries: number;
  readonly roundText: string | null;
  readonly roundDone: number;
  readonly roundTotal: number;
  readonly championName: string | null;
}

export function buildCard(t: Tournament, s: CardState) {
  const ch = (id: string | null) => (id ? channelMention(id) : "—");
  const lines = [
    `**Durum:** ${STATUS_LABEL[t.status]}`,
    `**Oyuncu:** ${s.entries}`,
    `**Kanallar:** başvuru ${ch(t.applyChannelId)} · fikstür ${ch(t.fixtureChannelId)} · maç ${ch(t.matchChannelId)}`,
    `**Maç:** ${MATCH_FORMAT}`,
  ];
  if (s.roundText) lines.push(`**Tur:** ${s.roundText} · ${s.roundDone}/${s.roundTotal} maç kesin`);
  if (s.championName) lines.push(`**Şampiyon:** 🏆 ${s.championName}`);
  if (t.status === "open") lines.push("", "Başvurular bitince **Başvuruları Kapat**, sonra **Kurayı Çek ve Başlat**.");
  if (t.status === "closed") lines.push("", "Kura rastgele çekilir. Oyuncu sayısı tekse yalnızca 1 oyuncu turu bay geçer.");
  if (t.status === "running") lines.push("", "Sonuçları oyuncular alt başlıktan bildirir; rakip ya da yetkili onaylar. Tur bitince sıradaki tur kendiliğinden açılır.");
  const embed = new EmbedBuilder().setColor(MANAGE_COLOR).setTitle(`⚔️ ${t.name}`).setDescription(lines.join("\n")).setFooter({ text: FOOTER });

  const b = (id: string, label: string, emoji: string, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (t.status === "open") {
    row.addComponents(b(TV_IDS.setup(t.id), "Ad / Kanallar", "📡"), b(TV_IDS.postPanel(t.id), "Başvuru Panelini At", "📨"), b(TV_IDS.close(t.id), "Başvuruları Kapat", "🔒", ButtonStyle.Primary), b(TV_IDS.cancel(t.id), "İptal Et", "⛔", ButtonStyle.Danger));
  } else if (t.status === "closed") {
    row.addComponents(b(TV_IDS.setup(t.id), "Ad / Kanallar", "📡"), b(TV_IDS.reopen(t.id), "Başvuruları Aç", "🔓"), b(TV_IDS.draw(t.id), "Kurayı Çek ve Başlat", "🎲", ButtonStyle.Success), b(TV_IDS.cancel(t.id), "İptal Et", "⛔", ButtonStyle.Danger));
  } else if (t.status === "running") {
    row.addComponents(b(TV_IDS.refresh(t.id), "Fikstürü Yenile", "🔄"), b(TV_IDS.correct(t.id), "Sonuç Düzelt", "🛠️"));
    if (t.currentRound === 1) row.addComponents(b(TV_IDS.reset(t.id), "Kurayı Sıfırla", "♻️", ButtonStyle.Danger));
  }
  row.addComponents(b(TV_IDS.card(t.id), "Kartı Yenile", "🔁"));
  const rows = [row];
  // kura öncesi oyuncu değiştirme (ör. sunucudan çıkmış oyuncunun yerine yenisi; kullanıcı isteği 2026-10-11)
  if (t.status === "open" || t.status === "closed") rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(b(TV_IDS.swap(t.id), "Oyuncu Değiştir", "🔀")));
  return { embeds: [embed], components: rows };
}

export function confirmRow(customId: string, label: string, emoji: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(customId).setLabel(label).setEmoji(emoji).setStyle(ButtonStyle.Danger));
}

/** Yetkili "Oyuncu Değiştir": çıkan oyuncu yazıyla (sunucuda olmayabilir), giren kişi seçiciyle; girenin kaydı yoksa isim + ID. */
export function buildSwapModal(t: Tournament): ModalBuilder {
  const text = (id: string, required: boolean, placeholder: string, min: number, max: number) =>
    new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMinLength(min).setMaxLength(max).setPlaceholder(placeholder).setRequired(required);
  return new ModalBuilder()
    .setCustomId(TV_IDS.swapForm(t.id))
    .setTitle("Oyuncu Değiştir")
    .addLabelComponents(
      new LabelBuilder().setLabel("Çıkacak oyuncu").setDescription("Oyun içi ID'si (#d5sdl6) ya da oyun içi ismi.").setTextInputComponent(text(TV_FIELDS.swapOut, true, "#c48f57", 2, GAME_NAME_MAX)),
      new LabelBuilder().setLabel("Girecek oyuncu").setDescription("Sunucudaki Discord hesabı.").setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId(TV_FIELDS.swapIn).setMinValues(1).setMaxValues(1)),
      new LabelBuilder().setLabel("Girecek oyuncunun oyun içi ismi").setDescription("Yalnızca veritabanında kaydı yoksa gerekir.").setTextInputComponent(text(TV_FIELDS.swapName, false, "Oyundaki adı", GAME_NAME_MIN, GAME_NAME_MAX)),
      new LabelBuilder().setLabel("Girecek oyuncunun oyun içi ID'si").setDescription("Yalnızca veritabanında kaydı yoksa gerekir.").setTextInputComponent(text(TV_FIELDS.swapId, false, "#c48f57", 3, 13)),
    );
}

/** Yetkili "Sonuç Düzelt": düzeltilebilir kesin maçların listesi (seçim başına 25, en fazla 5 seçim). */
export function buildCorrectionPicker(t: Tournament, items: ReadonlyArray<{ id: number; label: string; description: string }>) {
  const rows: ActionRowBuilder<StringSelectMenuBuilder>[] = [];
  for (let i = 0; i < items.length && rows.length < 5; i += 25) {
    const part = items.slice(i, i + 25);
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(TV_IDS.correctSelect(t.id, rows.length))
          .setPlaceholder(items.length > 25 ? `Düzeltilecek maç (${i + 1}-${i + part.length})` : "Düzeltilecek maçı seç")
          .addOptions(part.map((x) => new StringSelectMenuOptionBuilder().setValue(String(x.id)).setLabel(x.label.slice(0, 100)).setDescription(x.description.slice(0, 100)))),
      ),
    );
  }
  return rows;
}

/** Seçilen maç için düzeltme yolları: skoru yeniden yaz ya da hükmenle galibi seç. */
export function buildCorrectionActions(m: TMatch, n: MatchNames) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TV_IDS.correctScore(m.id)).setLabel("Skoru Yeniden Yaz").setEmoji("✏️").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(TV_IDS.correctForfeit(m.id, m.p1)).setLabel(`${n.p1} kazansın`.slice(0, 80)).setEmoji("⚖️").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(TV_IDS.correctForfeit(m.id, m.p2!)).setLabel(`${n.p2} kazansın`.slice(0, 80)).setEmoji("⚖️").setStyle(ButtonStyle.Danger),
  );
}

export function buildCorrectionScoreModal(m: TMatch, n: MatchNames): ModalBuilder {
  return buildFixModal(m, n).setCustomId(TV_IDS.correctScoreForm(m.id)).setTitle("Sonucu Düzelt (yetkili)");
}

// ---------------------------------------------------------------- Başvuru

export function buildApplyButtons(t: Tournament): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TV_IDS.apply(t.id)).setLabel("Başvur").setEmoji("⚔️").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(TV_IDS.withdraw(t.id)).setLabel("Başvurumu Geri Çek").setEmoji("↩️").setStyle(ButtonStyle.Secondary),
  );
}

/** Başvuru panelinin yazılı yedeği. */
export function buildApplyEmbed(t: Tournament, entries: number): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(t.status === "open" ? UI_COLORS.info : UI_COLORS.neutral)
    .setTitle(`⚔️ ${t.name}`)
    .setDescription([`**${entries}** başvuru · ${STATUS_LABEL[t.status]}`, "", ...APPLY_RULES.map((l) => `• ${l}`)].join("\n"))
    .setFooter({ text: FOOTER });
}

/** Veritabanında olmayan başvurana: yalnızca oyun içi isim + ID (mevki sorulmaz). */
export function buildApplyModal(t: Tournament): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(TV_IDS.applyForm(t.id))
    .setTitle("1v1 Turnuva Başvurusu")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Oyun içi isim")
        .setDescription("Oyundaki adın, birebir aynı yazılmalı.")
        .setTextInputComponent(new TextInputBuilder().setCustomId(TV_FIELDS.gameName).setStyle(TextInputStyle.Short).setMinLength(GAME_NAME_MIN).setMaxLength(GAME_NAME_MAX).setRequired(true)),
      new LabelBuilder()
        .setLabel("Oyun içi ID")
        .setDescription("# ile başlayan ID. Örnek: #c48f57. Daha önce kayıtlıysan aynı ID ile eski kaydından devam edersin.")
        .setTextInputComponent(new TextInputBuilder().setCustomId(TV_FIELDS.gameId).setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(13).setPlaceholder("#c48f57").setRequired(true)),
    );
}

// ---------------------------------------------------------------- Maç

export interface MatchNames {
  readonly p1: string;
  readonly p2: string;
  readonly p1UserId: string;
  readonly p2UserId: string;
}

export function buildMatchButtons(m: TMatch): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TV_IDS.report(m.id)).setLabel("Sonucu Bildir").setEmoji("📝").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(TV_IDS.fix(m.id)).setLabel("Skoru Yaz (yetkili)").setEmoji("✏️").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(TV_IDS.forfeit(m.id)).setLabel("Hükmen (yetkili)").setEmoji("⚖️").setStyle(ButtonStyle.Secondary),
  );
}

/** Maç konusunun açılış satırı: iki oyuncu etiketli. */
export function matchContent(n: MatchNames, roundText: string): string {
  return `${userMention(n.p1UserId)} 🆚 ${userMention(n.p2UserId)} · **${roundText}** maçınız burada. Saati yazışarak ayarlayın; ${MATCH_FORMAT.toLocaleLowerCase("tr-TR")}.`;
}

/** Maç kartının yazılı yedeği. */
export function buildMatchEmbed(t: Tournament, roundText: string, n: MatchNames): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(UI_COLORS.info)
    .setTitle(`⚔️ ${t.name} · ${roundText}`)
    .setDescription([`**${n.p1}** 🆚 **${n.p2}**`, "", ...MATCH_RULES.map((l) => `• ${l}`)].join("\n"))
    .setFooter({ text: FOOTER });
}

export function buildReportModal(m: TMatch, opponentName: string): ModalBuilder {
  const goals = (id: string, label: string) =>
    new LabelBuilder().setLabel(label.slice(0, 45)).setTextInputComponent(new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(2).setPlaceholder("0").setRequired(true));
  return new ModalBuilder().setCustomId(TV_IDS.reportForm(m.id)).setTitle("Maç Sonucu").addLabelComponents(goals(TV_FIELDS.own, "Senin golün"), goals(TV_FIELDS.their, `Rakibin golü (${opponentName})`));
}

export function buildFixModal(m: TMatch, n: MatchNames): ModalBuilder {
  const goals = (id: string, label: string, v: number | null) => {
    const input = new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(2).setRequired(true);
    if (v !== null) input.setValue(String(v));
    return new LabelBuilder().setLabel(label.slice(0, 45)).setTextInputComponent(input);
  };
  return new ModalBuilder().setCustomId(TV_IDS.fixForm(m.id)).setTitle("Skoru Yaz (yetkili)").addLabelComponents(goals(TV_FIELDS.p1, `${n.p1} golü`, m.p1Score), goals(TV_FIELDS.p2, `${n.p2} golü`, m.p2Score));
}

export function buildForfeitPicker(m: TMatch, n: MatchNames) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TV_IDS.forfeitPick(m.id, m.p1)).setLabel(`${n.p1} kazansın`.slice(0, 80)).setEmoji("⚖️").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(TV_IDS.forfeitPick(m.id, m.p2!)).setLabel(`${n.p2} kazansın`.slice(0, 80)).setEmoji("⚖️").setStyle(ButtonStyle.Danger),
  );
}

/** Bildirilen skorun onay kartı (yazılı; onay kartları yazılı kalır). */
export function buildReportCard(m: TMatch, n: MatchNames, reporterName: string) {
  const embed = new EmbedBuilder()
    .setColor(UI_COLORS.warning)
    .setTitle("⏳ Sonuç onay bekliyor")
    .setDescription(
      [
        `**${n.p1}** ${m.p1Score} - ${m.p2Score} **${n.p2}**`,
        `Bildiren: **${reporterName}**`,
        "",
        "Rakip **Onayla** derse kesinleşir. Skor yanlışsa rakip **Sonucu Bildir** ile doğru skoru girer; yetkili karar verir.",
      ].join("\n"),
    )
    .setFooter({ text: FOOTER });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TV_IDS.confirm(m.id)).setLabel("Onayla (rakip / yetkili)").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(TV_IDS.report(m.id)).setLabel("Skor Yanlış (rakip)").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

/** Skor yazısı: "3 - 1", hükmende "H", bay "BAY". (saf) */
export function scoreText(m: Pick<TMatch, "p1Score" | "p2Score" | "forfeit" | "status" | "p2">): string | null {
  if (m.p2 === null) return null;
  if (m.status !== "done") return null;
  if (m.forfeit) return "H";
  return m.p1Score === null || m.p2Score === null ? null : `${m.p1Score} - ${m.p2Score}`;
}

// ---------------------------------------------------------------- Profil

/** Profil kaydının derecesi. (saf) */
export function recordPlacement(rec: TournamentRecord, playerId: number): Placement {
  const t = rec.tournament;
  const lost = rec.matches.find((m) => m.won === false);
  return placementOf({
    finished: t.status === "finished",
    started: t.status === "running" || t.status === "finished",
    isChampion: t.championPlayerId === playerId,
    lostRound: lost?.round ?? null,
    reachedRound: Math.max(0, ...rec.matches.map((m) => m.round)),
    totalRounds: t.totalRounds,
  });
}

/** Profil satırındaki maç özeti: "Çeyrek Final · Ali 3-1 ✓". (saf) */
export function recordMatchText(m: TournamentRecord["matches"][number], totalRounds: number, opponentName: string): string {
  const r = roundLabel(m.round, totalRounds);
  if (m.bye) return `${r} · bay geçti`;
  const res = m.won === null ? "oynanacak" : m.forfeit ? (m.won ? "hükmen G" : "hükmen M") : `${m.own}-${m.their} ${m.won ? "G" : "M"}`;
  return `${r} · ${opponentName} · ${res}`;
}
