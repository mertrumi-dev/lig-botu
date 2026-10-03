// Kupa yönetimi görünümleri (yetkili paneli → Kupa Ayarla): kupa listesi, kupa kartı, takım / format / kanal / penaltı formları.
// Paneller tıklanan şeyler olduğu için yazılı kalır (görsel kuralının istisnası). Tek yerde üretilir.
// Maç sonuçlarını kaptanlar ligdeki gibi bildirir (fikstür mesajındaki buton); yetkili onay kanalında onaylar.
// customId'ler: kupa:panel | kupa:sec | kupa:takim:<id> | kupa:takimlig:<id> | kupa:takimsec:<id>:<lig|0> | kupa:format:<id>
//               kupa:formatform:<id> | kupa:kanal:<id>:<grup> | kupa:kanalform:<id>:<grup> | kupa:kura:<id> | kupa:baslat:<id>
//               kupa:baslatonay:<id> | kupa:penalti:<id> | kupa:penaltisec:<id> | kupa:penaltiform:<maç> | kupa:ilerle:<id>
//               kupa:ilerleonay:<id> | kupa:simdi:<id> | kupa:simdionay:<id> | kupa:yenile:<id>

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  TimestampStyles,
  time,
} from "discord.js";
import type { Cup, CupMatch, CupStatus } from "../db/cups.ts";
import type { League, LeagueChannelKey } from "../db/leagues.ts";
import { LEAGUE_CHANNEL_SETTINGS } from "../lig/channels.ts";
import { CUPS, CUP_KINDS, GROUP_COUNT_MAX, GROUP_SIZE_MAX, STAGE_LABEL, formatSummary, groupLetter, legsOf, teamsNeeded, type CupKind, type KnockoutStage } from "./format.ts";

export type CupChannelGroup = "tablo" | "mac";

export const KUPA_IDS = {
  panel: "kupa:panel",
  select: "kupa:sec",
  teams: (id: number) => `kupa:takim:${id}`,
  teamsLeague: (id: number) => `kupa:takimlig:${id}`,
  teamsSelect: (id: number, leagueId: number) => `kupa:takimsec:${id}:${leagueId}`,
  format: (id: number) => `kupa:format:${id}`,
  formatForm: (id: number) => `kupa:formatform:${id}`,
  channels: (id: number, group: CupChannelGroup) => `kupa:kanal:${id}:${group}`,
  channelsForm: (id: number, group: CupChannelGroup) => `kupa:kanalform:${id}:${group}`,
  draw: (id: number) => `kupa:kura:${id}`,
  start: (id: number) => `kupa:baslat:${id}`,
  startConfirm: (id: number) => `kupa:baslatonay:${id}`,
  penalty: (id: number) => `kupa:penalti:${id}`,
  penaltySelect: (id: number) => `kupa:penaltisec:${id}`,
  penaltyForm: (matchId: number) => `kupa:penaltiform:${matchId}`,
  advance: (id: number) => `kupa:ilerle:${id}`,
  advanceConfirm: (id: number) => `kupa:ilerleonay:${id}`,
  postNow: (id: number) => `kupa:simdi:${id}`,
  postNowConfirm: (id: number) => `kupa:simdionay:${id}`,
  refresh: (id: number) => `kupa:yenile:${id}`,
} as const;

export const KUPA_FIELDS = {
  groupCount: "grupsayisi",
  groupSize: "grupboyu",
  legs: "rovans",
  advance: "cikan",
  bestExtra: "enIyi",
  pens: "penalti",
} as const;

// ---------------------------------------------------------------- Kanallar

export interface CupChannelSetting {
  readonly key: LeagueChannelKey;
  readonly label: string;
  readonly description: string;
  readonly needs: readonly bigint[];
  readonly optional?: true;
}

const WITH_FILES = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];
const MANAGE = [...WITH_FILES, PermissionFlagsBits.ManageMessages];

const fromLeague = (key: LeagueChannelKey): CupChannelSetting => {
  const s = LEAGUE_CHANNEL_SETTINGS.find((x) => x.key === key)!;
  return { key, label: s.label, description: s.description, needs: s.needs };
};

/** Her kupanın kendi kanalları (kullanıcı 2026-10-03). Maç kanalları ligdekiyle aynı işi görür. */
export const CUP_CHANNEL_GROUPS: Record<CupChannelGroup, { readonly label: string; readonly settings: readonly CupChannelSetting[] }> = {
  tablo: {
    label: "Fikstür / Tablo Kanalları",
    settings: [
      { key: "fixtureChannelId", label: "Kupa fikstür kanalı", description: "Her gün 02:00'de o günün kupa maçları + Maç Sonucu Bildir butonu.", needs: WITH_FILES },
      { key: "standingsChannelId", label: "Grup tablosu / eleme ağacı kanalı", description: "Canlı grup tablosu ve eleme ağacı (tek mesaj, her sonuçta güncellenir, sabitlenir).", needs: MANAGE },
      { key: "announceChannelId", label: "Duyuru kanalı (isteğe bağlı)", description: "Şampiyon görseli; boşsa tablo kanalına.", needs: WITH_FILES, optional: true },
    ],
  },
  mac: {
    label: "Maç Kanalları",
    settings: [fromLeague("resultReviewChannelId"), fromLeague("resultsChannelId"), fromLeague("scheduleChannelId"), fromLeague("dailyMatchesChannelId")],
  },
};

const ALL_CHANNELS = [...CUP_CHANNEL_GROUPS.tablo.settings, ...CUP_CHANNEL_GROUPS.mac.settings];

export const isCupChannelGroup = (raw: string | undefined): raw is CupChannelGroup => raw === "tablo" || raw === "mac";

/** Kupanın ayarlanmamış zorunlu kanalları (kupa başlatılamaz). (saf) */
export function missingCupChannels(league: Pick<League, LeagueChannelKey>): string[] {
  return ALL_CHANNELS.filter((s) => !s.optional && !league[s.key]).map((s) => s.label);
}

/** Kanal formu: her ayar için kanal seçici; mevcut kanal seçili gelir; isteğe bağlılar boş bırakılabilir. */
export function buildCupChannelsModal(cup: Cup, league: League, group: CupChannelGroup): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(KUPA_IDS.channelsForm(cup.id, group)).setTitle(`${CUPS[cup.kind].short} — ${CUP_CHANNEL_GROUPS[group].label}`.slice(0, 45));
  for (const s of CUP_CHANNEL_GROUPS[group].settings) {
    const select = new ChannelSelectMenuBuilder().setCustomId(s.key).setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1);
    const current = league[s.key];
    if (current) select.setDefaultChannels(current);
    if (s.optional) select.setRequired(false);
    modal.addLabelComponents(new LabelBuilder().setLabel(s.label.slice(0, 45)).setDescription(s.description.slice(0, 100)).setChannelSelectMenuComponent(select));
  }
  return modal;
}

function channelsLine(league: League): string {
  const set = ALL_CHANNELS.filter((s) => league[s.key]).length;
  const missing = missingCupChannels(league);
  return missing.length === 0 ? `✅ ${set} kanal ayarlı` : `⚠️ eksik: ${missing.join(", ")}`;
}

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
  /** Maç motoru lig satırı: kanallar, paylaşılan son gün, sıradaki paylaşım */
  readonly league: League;
  readonly teams: readonly CupCardTeam[];
  /** Sezonda bitmemiş ligler (kurulumda uyarı) */
  readonly activeLeagues: readonly string[];
  /** Grup aşamasının toplam maç günü */
  readonly matchdays: number;
  /** Paylaşılan son günün maçlarından sonuçlanan / toplam */
  readonly dayProgress: { readonly decided: number; readonly total: number } | null;
  readonly groupsDone: boolean;
  /** Eleme: güncel tur, biten eşleşme / toplam */
  readonly round: { readonly stage: KnockoutStage; readonly done: number; readonly total: number } | null;
  /** Penaltı girilmesi gereken eşleşme sayısı */
  readonly penaltiesNeeded: number;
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
    `**Kanallar:** ${channelsLine(s.league)}`,
    `**Takım:** ${s.teams.length}${needed !== null ? ` / ${needed}` : ""}${cup.status === "setup" ? (drawn ? " · 🎲 kura çekildi" : " · kura çekilmedi") : ""}`,
  ];
  if (s.league.nextPostAt && cup.status !== "setup" && cup.status !== "finished") {
    lines.push(`**Sıradaki gün:** ${time(new Date(s.league.nextPostAt), TimestampStyles.LongDateTime)}`);
  }
  if (s.penaltiesNeeded > 0) lines.push(`⚠️ **${s.penaltiesNeeded}** eşleşme toplamda berabere bitti → **Penaltı Gir**`);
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
  const p = s.dayProgress;
  const progress = p ? ` (${p.decided}/${p.total} maç sonuçlandı)` : "";
  if (cup.status === "group") {
    if (s.groupsDone) return " · tüm grup maçları sonuçlandı → **Eleme Kurasını Çek**";
    const day = s.league.lastPostedRound;
    return day === 0 ? ` · ${s.matchdays} maç günü; 1. maç günü sıradaki paylaşımda atılır` : ` · ${Math.min(day, s.matchdays)}/${s.matchdays}. maç günü${progress}`;
  }
  if (cup.status === "knockout" && s.round) {
    const done = s.round.done === s.round.total;
    const next = s.round.stage === "final" ? "**Kupayı Bitir**" : "**Sonraki Turu Başlat**";
    return ` · ${STAGE_LABEL[s.round.stage]} (${s.round.done}/${s.round.total} eşleşme bitti)${done ? ` → ${next}` : progress}`;
  }
  if (cup.status === "finished") return s.championName ? ` · 🏆 Şampiyon: **${s.championName}**` : "";
  return "";
}

function channelButtons(cup: Cup): ButtonBuilder[] {
  return (Object.keys(CUP_CHANNEL_GROUPS) as CupChannelGroup[]).map((g) =>
    new ButtonBuilder().setCustomId(KUPA_IDS.channels(cup.id, g)).setLabel(CUP_CHANNEL_GROUPS[g].label).setEmoji("📡").setStyle(ButtonStyle.Secondary),
  );
}

export function buildCupCardButtons(cup: Cup, s: CupCardState): ActionRowBuilder<ButtonBuilder>[] {
  const refresh = new ButtonBuilder().setCustomId(KUPA_IDS.refresh(cup.id)).setLabel("Görselleri Yenile").setEmoji("🔄").setStyle(ButtonStyle.Secondary);
  const postNow = new ButtonBuilder()
    .setCustomId(KUPA_IDS.postNow(cup.id))
    .setLabel("Sıradaki Günü Şimdi At")
    .setEmoji("⏩")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(!s.league.nextPostAt);
  if (cup.status === "setup") {
    const f = cup.format;
    const countOk = f !== null && s.teams.length === teamsNeeded(f);
    const drawn = countOk && s.teams.every((t) => t.groupNo !== null);
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.teams(cup.id)).setLabel("Takım Seç").setEmoji("👥").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(KUPA_IDS.format(cup.id)).setLabel("Format").setEmoji("📐").setStyle(ButtonStyle.Primary),
        ...channelButtons(cup),
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.draw(cup.id)).setLabel(drawn ? "Kurayı Yeniden Çek" : "Kura Çek").setEmoji("🎲").setStyle(ButtonStyle.Secondary).setDisabled(!countOk),
        new ButtonBuilder()
          .setCustomId(KUPA_IDS.start(cup.id))
          .setLabel("Kupayı Başlat")
          .setEmoji("▶️")
          .setStyle(ButtonStyle.Success)
          .setDisabled(!drawn || missingCupChannels(s.league).length > 0),
      ),
    ];
  }
  if (cup.status === "group") {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.advance(cup.id)).setLabel("Eleme Kurasını Çek").setEmoji("🎲").setStyle(ButtonStyle.Success).setDisabled(!s.groupsDone),
        postNow,
        refresh,
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(...channelButtons(cup)),
    ];
  }
  if (cup.status === "knockout") {
    const done = s.round !== null && s.round.done === s.round.total;
    const final = s.round?.stage === "final";
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(KUPA_IDS.penalty(cup.id)).setLabel("Penaltı Gir").setEmoji("🥅").setStyle(ButtonStyle.Primary).setDisabled(s.penaltiesNeeded === 0 && !done),
        new ButtonBuilder()
          .setCustomId(KUPA_IDS.advance(cup.id))
          .setLabel(final ? "Kupayı Bitir" : "Sonraki Turu Başlat")
          .setEmoji(final ? "🏆" : "⏭️")
          .setStyle(ButtonStyle.Success)
          .setDisabled(!done),
        postNow,
        refresh,
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(...channelButtons(cup)),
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

// ---------------------------------------------------------------- Penaltı girişi

/** Eşleşmeyi bitiren maçın kısa adı: "Çeyrek Final rövanş · A - B (toplam 3-3)". */
export function penaltyLabel(m: CupMatch, names: ReadonlyMap<number, string>, agg: string): string {
  const stage = m.stage === "group" ? "Grup" : `${STAGE_LABEL[m.stage]}${legsOf(m.stage) === 2 ? " rövanş" : ""}`;
  return `${stage} · ${names.get(m.homeTeamId) ?? "?"} - ${names.get(m.awayTeamId) ?? "?"} (${agg})`.slice(0, 100);
}

export function buildPenaltyPicker(cup: Cup, options: ReadonlyArray<{ match: CupMatch; label: string }>) {
  const embed = new EmbedBuilder()
    .setColor(CUP_COLOR)
    .setTitle(`🥅 ${cupTitle(cup.kind)} — Penaltı Gir`)
    .setDescription("Toplam skoru berabere biten eşleşmeler. Maçı seç, penaltı skorunu gir (ev - deplasman, eşit olamaz). Yazılmış penaltı yeniden seçilerek düzeltilir; boş bırakılırsa silinir.")
    .setFooter({ text: "TYL Lig Botu · Kupa" });
  if (options.length === 0) return { embeds: [embed.setDescription("Şu an penaltı gerektiren eşleşme yok. Eşleşmenin bütün maçları onaylanınca ve toplam berabere kalınca burada görünür.")], components: [] };
  const select = new StringSelectMenuBuilder()
    .setCustomId(KUPA_IDS.penaltySelect(cup.id))
    .setPlaceholder("Maç seç")
    .addOptions(
      options.slice(0, 25).map((o) =>
        new StringSelectMenuOptionBuilder()
          .setValue(String(o.match.id))
          .setLabel(o.label)
          .setDescription(o.match.penHome !== null && o.match.penAway !== null ? `✅ penaltı ${o.match.penHome}-${o.match.penAway} · düzeltmek için seç` : "⏳ penaltı bekliyor"),
      ),
    );
  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

export function buildPenaltyModal(m: CupMatch, homeName: string, awayName: string): ModalBuilder {
  const pens = new TextInputBuilder().setCustomId(KUPA_FIELDS.pens).setStyle(TextInputStyle.Short).setMaxLength(5).setPlaceholder("örn. 4-3").setRequired(false);
  if (m.penHome !== null && m.penAway !== null) pens.setValue(`${m.penHome}-${m.penAway}`);
  return new ModalBuilder()
    .setCustomId(KUPA_IDS.penaltyForm(m.id))
    .setTitle(`${homeName} - ${awayName}`.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel(`Penaltılar (${homeName} - ${awayName})`.slice(0, 45)).setDescription("Boş bırakılırsa yazılı penaltı silinir").setTextInputComponent(pens));
}
