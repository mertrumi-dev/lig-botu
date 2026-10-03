// Kupa yönetimi görünümleri (yetkili paneli → Kupa Ayarla): kupa listesi, kupa kartı, takım / format / kanal / sonuç formları.
// Paneller tıklanan şeyler olduğu için yazılı kalır (görsel kuralının istisnası). Tek yerde üretilir.
// customId'ler: kupa:panel | kupa:sec | kupa:takim:<id> | kupa:takimlig:<id> | kupa:takimsec:<id>:<lig|0> | kupa:format:<id>
//               kupa:formatform:<id> | kupa:kanal:<id> | kupa:kanalform:<id> | kupa:kura:<id> | kupa:baslat:<id> | kupa:baslatonay:<id>
//               kupa:sonuc:<id> | kupa:sonucsec:<id> | kupa:sonucform:<maç> | kupa:ilerle:<id> | kupa:ilerleonay:<id> | kupa:yenile:<id>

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
  channelMention,
} from "discord.js";
import type { Cup, CupMatch, CupStatus } from "../db/cups.ts";
import { CUPS, CUP_KINDS, GROUP_COUNT_MAX, GROUP_SIZE_MAX, STAGE_LABEL, formatSummary, groupLetter, legsOf, teamsNeeded, type CupKind, type KnockoutStage } from "./format.ts";

export const KUPA_IDS = {
  panel: "kupa:panel",
  select: "kupa:sec",
  teams: (id: number) => `kupa:takim:${id}`,
  teamsLeague: (id: number) => `kupa:takimlig:${id}`,
  teamsSelect: (id: number, leagueId: number) => `kupa:takimsec:${id}:${leagueId}`,
  format: (id: number) => `kupa:format:${id}`,
  formatForm: (id: number) => `kupa:formatform:${id}`,
  channel: (id: number) => `kupa:kanal:${id}`,
  channelForm: (id: number) => `kupa:kanalform:${id}`,
  draw: (id: number) => `kupa:kura:${id}`,
  start: (id: number) => `kupa:baslat:${id}`,
  startConfirm: (id: number) => `kupa:baslatonay:${id}`,
  result: (id: number) => `kupa:sonuc:${id}`,
  resultSelect: (id: number) => `kupa:sonucsec:${id}`,
  resultForm: (matchId: number) => `kupa:sonucform:${matchId}`,
  advance: (id: number) => `kupa:ilerle:${id}`,
  advanceConfirm: (id: number) => `kupa:ilerleonay:${id}`,
  refresh: (id: number) => `kupa:yenile:${id}`,
} as const;

export const KUPA_FIELDS = {
  groupCount: "grupsayisi",
  groupSize: "grupboyu",
  legs: "rovans",
  advance: "cikan",
  bestExtra: "enIyi",
  channel: "kanal",
  home: "ev",
  away: "dep",
  pens: "penalti",
} as const;

/** Lig yönetimiyle aynı altın renk (lig yönetimi istisnası; ui.ts). */
const CUP_COLOR = 0xf1c40f;

export const CUP_STATUS_LABEL: Record<CupStatus, string> = {
  setup: "⚙️ Kurulum",
  group: "🟢 Grup aşaması",
  knockout: "🟢 Eleme turları",
  finished: "🏁 Bitti",
};

export const cupTitle = (kind: CupKind) => `${CUPS[kind].name} (${CUPS[kind].short})`;

// ---------------------------------------------------------------- Kupa listesi

export function buildCupManager(seasonNumber: number, cups: readonly Cup[], teamCounts: ReadonlyMap<number, number>) {
  const byKind = new Map(cups.map((c) => [c.kind, c]));
  const lines = CUP_KINDS.map((k) => {
    const c = byKind.get(k);
    return c ? `• **${cupTitle(k)}** — ${CUP_STATUS_LABEL[c.status]} · ${teamCounts.get(c.id) ?? 0} takım` : `• **${cupTitle(k)}** — henüz kurulmadı`;
  });
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`🏆 Sezon ${seasonNumber} — Kupalar`)
    .setDescription(
      [
        ...lines,
        "",
        "Kupa seç: takımlarını (hangi ligden) seç, formatı (grup sayısı, grup başına takım, gruptan çıkanlar) ve kanalı ayarla, kura çek, başlat.",
        "Grup aşaması lig usulü; eleme turları UCL gibi rövanşlı (toplam skor, eşitse penaltı), final tek maç.",
      ].join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu · Kupa" });
  const select = new StringSelectMenuBuilder()
    .setCustomId(KUPA_IDS.select)
    .setPlaceholder("Kupa seç")
    .addOptions(
      CUP_KINDS.map((k) => {
        const c = byKind.get(k);
        return new StringSelectMenuOptionBuilder().setValue(k).setLabel(cupTitle(k)).setDescription(c ? CUP_STATUS_LABEL[c.status] : "Henüz kurulmadı — seçince kurulum başlar");
      }),
    );
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

// ---------------------------------------------------------------- Kupa kartı

export interface CupCardTeam {
  readonly id: number;
  readonly name: string;
  readonly groupNo: number | null;
  /** Geldiği lig adı (ligsiz takım için null) */
  readonly leagueName: string | null;
}

export interface CupCardState {
  readonly seasonNumber: number;
  readonly teams: readonly CupCardTeam[];
  /** Sezonda bitmemiş ligler (kurulumda uyarı) */
  readonly activeLeagues: readonly string[];
  /** Grup aşaması: toplam maç günü ve güncel maç gününde girilen / toplam maç */
  readonly matchdays: number;
  readonly matchdayProgress: { readonly played: number; readonly total: number } | null;
  readonly groupsDone: boolean;
  /** Eleme: güncel tur, biten eşleşme / toplam */
  readonly round: { readonly stage: KnockoutStage; readonly done: number; readonly total: number } | null;
  readonly championName: string | null;
}

function list(names: readonly string[]): string {
  const text = names.join(", ");
  return (text || "—").slice(0, 1024);
}

export function buildCupCard(cup: Cup, s: CupCardState): EmbedBuilder {
  const f = cup.format;
  const needed = f ? teamsNeeded(f) : null;
  const drawn = s.teams.length > 0 && s.teams.every((t) => t.groupNo !== null);
  const lines = [
    `**Durum:** ${CUP_STATUS_LABEL[cup.status]}${statusDetail(cup, s)}`,
    `**Format:** ${f ? formatSummary(f) : "⚠️ ayarlanmadı (**Format**)"}`,
    `**Kanal:** ${cup.channelId ? channelMention(cup.channelId) : "⚠️ ayarlanmadı (**Kanal**)"}`,
    `**Takım:** ${s.teams.length}${needed !== null ? ` / ${needed}` : ""}${cup.status === "setup" ? (drawn ? " · 🎲 kura çekildi" : " · kura çekilmedi") : ""}`,
  ];
  if (cup.status === "setup" && s.activeLeagues.length > 0) {
    lines.push(`⚠️ Sezonda devam eden lig var: ${s.activeLeagues.join(", ")}. Kupalar normalde ligler bitince başlar.`);
  }
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`🏆 ${cupTitle(cup.kind)} — Sezon ${s.seasonNumber}`)
    .setDescription(lines.join("\n"))
    .setFooter({ text: "TYL Lig Botu · Kupa" })
    .setTimestamp();

  if (drawn) {
    const groups = new Map<number, string[]>();
    for (const t of s.teams) groups.set(t.groupNo!, [...(groups.get(t.groupNo!) ?? []), t.name]);
    for (const [g, names] of [...groups].sort((a, b) => a[0] - b[0]).slice(0, 25)) embed.addFields({ name: `${groupLetter(g)} Grubu`, value: list(names), inline: true });
  } else {
    // Kura öncesi: takımlar geldikleri lige göre (lig seviyeleri ileride buna dayanacak).
    const byLeague = new Map<string, string[]>();
    for (const t of s.teams) {
      const key = t.leagueName ?? "Ligsiz takımlar";
      byLeague.set(key, [...(byLeague.get(key) ?? []), t.name]);
    }
    for (const [league, names] of [...byLeague].slice(0, 25)) embed.addFields({ name: `${league} (${names.length})`, value: list(names) });
  }
  return embed;
}

function statusDetail(cup: Cup, s: CupCardState): string {
  if (cup.status === "group") {
    const p = s.matchdayProgress;
    if (s.groupsDone) return " · tüm grup maçları oynandı → **Eleme Kurasını Çek**";
    return ` · ${cup.currentMatchday}/${s.matchdays}. maç günü${p ? ` (${p.played}/${p.total} maç girildi)` : ""}`;
  }
  if (cup.status === "knockout" && s.round) {
    const done = s.round.done === s.round.total;
    const next = s.round.stage === "final" ? "**Kupayı Bitir**" : "**Sonraki Turu Başlat**";
    return ` · ${STAGE_LABEL[s.round.stage]} (${s.round.done}/${s.round.total} eşleşme bitti)${done ? ` → ${next}` : ""}`;
  }
  if (cup.status === "finished") return s.championName ? ` · 🏆 Şampiyon: **${s.championName}**` : "";
  return "";
}

export function buildCupCardButtons(cup: Cup, s: CupCardState): ActionRowBuilder<ButtonBuilder>[] {
  const refresh = new ButtonBuilder().setCustomId(KUPA_IDS.refresh(cup.id)).setLabel("Görselleri Yenile").setEmoji("🔄").setStyle(ButtonStyle.Secondary);
  if (cup.status === "setup") {
    const f = cup.format;
    const countOk = f !== null && s.teams.length === teamsNeeded(f);
    const drawn = countOk && s.teams.every((t) => t.groupNo !== null);
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.teams(cup.id)).setLabel("Takım Seç").setEmoji("👥").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(KUPA_IDS.format(cup.id)).setLabel("Format").setEmoji("📐").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(KUPA_IDS.channel(cup.id)).setLabel("Kanal").setEmoji("📡").setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.draw(cup.id)).setLabel(drawn ? "Kurayı Yeniden Çek" : "Kura Çek").setEmoji("🎲").setStyle(ButtonStyle.Secondary).setDisabled(!countOk),
        new ButtonBuilder().setCustomId(KUPA_IDS.start(cup.id)).setLabel("Kupayı Başlat").setEmoji("▶️").setStyle(ButtonStyle.Success).setDisabled(!drawn || !cup.channelId),
      ),
    ];
  }
  if (cup.status === "group") {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.result(cup.id)).setLabel("Sonuç Gir").setEmoji("📝").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(KUPA_IDS.advance(cup.id)).setLabel("Eleme Kurasını Çek").setEmoji("🎲").setStyle(ButtonStyle.Success).setDisabled(!s.groupsDone),
        new ButtonBuilder().setCustomId(KUPA_IDS.channel(cup.id)).setLabel("Kanal").setEmoji("📡").setStyle(ButtonStyle.Secondary),
        refresh,
      ),
    ];
  }
  if (cup.status === "knockout") {
    const done = s.round !== null && s.round.done === s.round.total;
    const final = s.round?.stage === "final";
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.result(cup.id)).setLabel("Sonuç Gir").setEmoji("📝").setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(KUPA_IDS.advance(cup.id))
          .setLabel(final ? "Kupayı Bitir" : "Sonraki Turu Başlat")
          .setEmoji(final ? "🏆" : "⏭️")
          .setStyle(ButtonStyle.Success)
          .setDisabled(!done),
        new ButtonBuilder().setCustomId(KUPA_IDS.channel(cup.id)).setLabel("Kanal").setEmoji("📡").setStyle(ButtonStyle.Secondary),
        refresh,
      ),
    ];
  }
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(refresh)];
}

// ---------------------------------------------------------------- Takım seçimi

export interface LeagueChoice {
  /** 0 = ligsiz takımlar */
  readonly id: number;
  readonly name: string;
  readonly teamCount: number;
}

/** Önce lig seçilir (bir seçim listesi en fazla 25 takım gösterir; her lig ayrı seçilir). */
export function buildLeagueChooser(cup: Cup, leagues: readonly LeagueChoice[]) {
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`👥 ${cupTitle(cup.kind)} — Takım Seç`)
    .setDescription("Önce takımların geldiği ligi seç; sonra o ligden kupaya girecek takımları işaretle. Her lig için ayrı yapılır. Bir takım sezonda tek kupada olabilir.")
    .setFooter({ text: "TYL Lig Botu · Kupa" });
  const select = new StringSelectMenuBuilder()
    .setCustomId(KUPA_IDS.teamsLeague(cup.id))
    .setPlaceholder("Lig seç")
    .addOptions(leagues.slice(0, 25).map((l) => new StringSelectMenuOptionBuilder().setValue(String(l.id)).setLabel(l.name.slice(0, 100)).setDescription(`${l.teamCount} takım`)));
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

export interface TeamChoice {
  readonly id: number;
  readonly name: string;
  /** Bu kupada şu an seçili */
  readonly selected: boolean;
}

export function buildTeamPicker(cup: Cup, leagueId: number, leagueName: string, teams: readonly TeamChoice[], takenElsewhere: readonly string[]) {
  const shown = teams.slice(0, 25);
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`👥 ${cupTitle(cup.kind)} — ${leagueName}`)
    .setDescription(
      [
        "Bu ligden kupaya girecek takımları işaretle. İşareti kaldırılan takım kupadan çıkar. Takım listesi değişince kura sıfırlanır.",
        takenElsewhere.length > 0 ? `Başka kupada olduğu için listede yok: ${takenElsewhere.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu · Kupa" });
  if (shown.length === 0) return { embeds: [embed.setDescription("Bu ligden seçilebilecek takım yok.")], components: [] };
  const select = new StringSelectMenuBuilder()
    .setCustomId(KUPA_IDS.teamsSelect(cup.id, leagueId))
    .setPlaceholder("Takımları seç")
    .setMinValues(0)
    .setMaxValues(shown.length)
    .addOptions(shown.map((t) => new StringSelectMenuOptionBuilder().setValue(String(t.id)).setLabel(t.name.slice(0, 100)).setDefault(t.selected)));
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

// ---------------------------------------------------------------- Format / kanal formları

function numberInput(id: string, value: number | null | undefined, placeholder: string, required = true): TextInputBuilder {
  const t = new TextInputBuilder().setCustomId(id).setStyle(TextInputStyle.Short).setMaxLength(2).setPlaceholder(placeholder).setRequired(required);
  if (value !== null && value !== undefined) t.setValue(String(value));
  return t;
}

export function buildFormatModal(cup: Cup): ModalBuilder {
  const f = cup.format;
  const legs = new StringSelectMenuBuilder()
    .setCustomId(KUPA_FIELDS.legs)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      new StringSelectMenuOptionBuilder().setValue("1").setLabel("Tek maç").setDescription("Grupta herkes herkesle bir kez").setDefault((f?.groupLegs ?? 1) === 1),
      new StringSelectMenuOptionBuilder().setValue("2").setLabel("Rövanşlı").setDescription("Grupta herkes herkesle iki kez (iç saha / deplasman)").setDefault(f?.groupLegs === 2),
    );
  return new ModalBuilder()
    .setCustomId(KUPA_IDS.formatForm(cup.id))
    .setTitle(`${CUPS[cup.kind].short} — Format`)
    .addLabelComponents(
      new LabelBuilder().setLabel("Grup sayısı").setDescription(`1-${GROUP_COUNT_MAX}`).setTextInputComponent(numberInput(KUPA_FIELDS.groupCount, f?.groupCount, "örn. 4")),
      new LabelBuilder().setLabel("Grup başına takım").setDescription(`2-${GROUP_SIZE_MAX}; toplam takım = grup sayısı × bu`).setTextInputComponent(numberInput(KUPA_FIELDS.groupSize, f?.groupSize, "örn. 4")),
      new LabelBuilder().setLabel("Grup maçları").setStringSelectMenuComponent(legs),
      new LabelBuilder().setLabel("Her gruptan çıkan (ilk kaç)").setDescription("Toplam çıkan 2 / 4 / 8 / 16 olmalı → final / yarı / çeyrek / son 16").setTextInputComponent(numberInput(KUPA_FIELDS.advance, f?.advancePerGroup, "örn. 2")),
      new LabelBuilder()
        .setLabel("En iyi sıradakilerden çıkan")
        .setDescription("Örn. her gruptan 2 çıkıyorsa en iyi kaç 3. de çıksın; yoksa 0")
        .setTextInputComponent(numberInput(KUPA_FIELDS.bestExtra, f?.bestExtra ?? 0, "0", false)),
    );
}

export function buildChannelModal(cup: Cup): ModalBuilder {
  const select = new ChannelSelectMenuBuilder().setCustomId(KUPA_FIELDS.channel).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
  if (cup.channelId) select.setDefaultChannels(cup.channelId);
  return new ModalBuilder()
    .setCustomId(KUPA_IDS.channelForm(cup.id))
    .setTitle(`${CUPS[cup.kind].short} — Kanal`)
    .addLabelComponents(
      new LabelBuilder().setLabel("Kupa kanalı").setDescription("Grup tabloları, fikstürler, sonuçlar, eleme ağacı ve şampiyon görseli buraya düşer.").setChannelSelectMenuComponent(select),
    );
}

// ---------------------------------------------------------------- Sonuç girişi

export function matchLabel(m: CupMatch, names: ReadonlyMap<number, string>): string {
  const where = m.stage === "group" ? `${groupLetter(m.groupNo ?? 1)} · ${m.matchday}. gün` : `${STAGE_LABEL[m.stage]} ${legsOf(m.stage) === 2 ? (m.leg === 1 ? "1. maç" : "rövanş") : ""}`.trim();
  const score = m.status === "played" ? ` (${m.homeScore}-${m.awayScore})` : "";
  return `${where} · ${names.get(m.homeTeamId) ?? "?"} - ${names.get(m.awayTeamId) ?? "?"}${score}`.slice(0, 100);
}

export function buildResultPicker(cup: Cup, matches: readonly CupMatch[], names: ReadonlyMap<number, string>) {
  const shown = matches.slice(0, 25);
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`📝 ${cupTitle(cup.kind)} — Sonuç Gir`)
    .setDescription(
      [
        "Maçı seç; skoru gir. Girilmiş bir maç yeniden seçilirse sonuç düzeltilir (kanaldaki görsel de güncellenir).",
        matches.length > shown.length ? `Listede ilk 25 maç var (${matches.length} maç); önce girilmemişler.` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .setFooter({ text: "TYL Lig Botu · Kupa" });
  if (shown.length === 0) return { embeds: [embed.setDescription("Şu an sonuç girilecek maç yok.")], components: [] };
  const select = new StringSelectMenuBuilder()
    .setCustomId(KUPA_IDS.resultSelect(cup.id))
    .setPlaceholder("Maç seç")
    .addOptions(
      shown.map((m) =>
        new StringSelectMenuOptionBuilder()
          .setValue(String(m.id))
          .setLabel(matchLabel(m, names))
          .setDescription(m.status === "played" ? "✅ girildi · düzeltmek için seç" : "⏳ sonuç bekliyor"),
      ),
    );
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

/** Skor formu. Penaltı alanı yalnızca eşleşmeyi bitiren eleme maçında (toplam eşitse zorunlu). */
export function buildResultModal(m: CupMatch, homeName: string, awayName: string, decidingLeg: boolean): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(KUPA_IDS.resultForm(m.id))
    .setTitle(`${homeName} - ${awayName}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel(`${homeName} golü`.slice(0, 45)).setTextInputComponent(numberInput(KUPA_FIELDS.home, m.homeScore, "0")),
      new LabelBuilder().setLabel(`${awayName} golü`.slice(0, 45)).setTextInputComponent(numberInput(KUPA_FIELDS.away, m.awayScore, "0")),
    );
  if (decidingLeg) {
    const pens = new TextInputBuilder().setCustomId(KUPA_FIELDS.pens).setStyle(TextInputStyle.Short).setMaxLength(5).setPlaceholder("örn. 4-3").setRequired(false);
    if (m.penHome !== null && m.penAway !== null) pens.setValue(`${m.penHome}-${m.penAway}`);
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Penaltılar (ev - deplasman)")
        .setDescription(m.stage === "final" ? "Yalnızca maç berabere bittiyse" : "Yalnızca toplam skor berabereyse")
        .setTextInputComponent(pens),
    );
  }
  return modal;
}
