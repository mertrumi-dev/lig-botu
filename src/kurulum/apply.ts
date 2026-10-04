// Sunucu kurulumunun Discord tarafı: anlık görüntü alma, plan girdisini veritabanından kurma ve planı uygulama
// (roller → kategoriler → kanallar + bot ayarları → paneller). Planın kendisi saf: `plan.ts`.
// Hata yolu: bir rol/kanal açılamazsa uyarı yazılır, kalanlar sürer; tekrar çalıştırmak eksiği tamamlar (ada göre bağlanır).

import { ChannelType, OverwriteType, PermissionFlagsBits, type Guild, type GuildMember, type OverwriteResolvable } from "discord.js";
import { listCups, cupLeague } from "../db/cups.ts";
import { listOpenLeagues, setLeagueChannels, type LeagueChannelKey } from "../db/leagues.ts";
import { getCurrentSeason } from "../db/seasons.ts";
import { getGuildSettings, setGuildSetting } from "../db/settings.ts";
import { buildKayitPanel, buildTakimPanel } from "../discord/commands/panel.ts";
import type { AppContext } from "../discord/types.ts";
import { refreshLeaderboard, refreshRankedPanel, refreshRushQueue } from "../elo/flow.ts";
import { renderChannelBanner } from "../gorsel/afis.ts";
import { CUPS } from "../kupa/format.ts";
import { CUP_CHANNEL_GROUPS } from "../kupa/panel.ts";
import { upsertRulesCard } from "../kurallar/card.ts";
import { LEAGUE_CHANNEL_SETTINGS } from "../lig/channels.ts";
import { log } from "../logger.ts";
import { buildMatchPanel } from "../mac/view.ts";
import { TEAM_SIZE_MAX, TEAM_SIZE_MIN } from "../takim/validation.ts";
import { buildYetkiliPanel } from "../yetkili/panel.ts";
import {
  GUILD_CATEGORIES,
  ROLE_SPECS,
  buildPlan,
  normalizeName,
  type Access,
  type GuildChannelKey,
  type GuildSnapshot,
  type LeagueInput,
  type PanelKind,
  type Plan,
  type PlanInput,
  type RoleKey,
} from "./plan.ts";

/** Kurulum için botun sunucu genelinde ihtiyaç duyduğu izinler (kanal/rol açmak, kanal izinlerini yazmak). */
export const REQUIRED_BOT_PERMISSIONS: ReadonlyArray<readonly [bigint, string]> = [
  [PermissionFlagsBits.ManageChannels, "Kanalları Yönet"],
  [PermissionFlagsBits.ManageRoles, "Rolleri Yönet"],
];

export function missingBotPermissions(me: GuildMember | null): string[] {
  if (!me) return ["Bot üyesi bulunamadı"];
  return REQUIRED_BOT_PERMISSIONS.filter(([bit]) => !me.permissions.has(bit)).map(([, label]) => label);
}

/** Kurulumu yalnızca sunucu sahibi ya da Yönetici izni olan biri çalıştırır (rol/kanal açar). */
export function canRunSetup(member: GuildMember): boolean {
  return member.id === member.guild.ownerId || member.permissions.has(PermissionFlagsBits.Administrator);
}

export async function takeSnapshot(guild: Guild): Promise<GuildSnapshot> {
  const roles = await guild.roles.fetch();
  const channels = await guild.channels.fetch();
  return {
    roles: [...roles.values()].filter((r) => r.id !== guild.id && !r.managed).map((r) => ({ id: r.id, name: r.name })),
    channels: [...channels.values()]
      .filter((c) => c !== null)
      .map((c) => ({ id: c.id, name: c.name, type: c.type === ChannelType.GuildText ? "text" : c.type === ChannelType.GuildCategory ? "category" : "other", parentId: c.parentId })),
  };
}

const up = (s: string) => s.toLocaleUpperCase("tr-TR");
const FIXTURE = { key: "fixtureChannelId", label: "Fikstür kanalı", description: "Haftalık fikstür görseli (her gün 02:00)." } as const;
const STANDINGS = { key: "standingsChannelId", label: "Puan durumu kanalı", description: "Canlı puan durumu (her sonuçta güncellenir)." } as const;

/** Bitmemiş ligler, bu sezonun bitmemiş kupaları ve (verildiyse) henüz oluşturulmamış lig için kategori girdileri. */
export function leagueInputs(ctx: AppContext, guildId: string, ligName: string | null): LeagueInput[] {
  const out: LeagueInput[] = [];
  const leagues = listOpenLeagues(ctx.db, guildId);
  for (const l of leagues) {
    out.push({
      leagueId: l.id,
      categoryName: `🏆 ${up(l.name)}`,
      isCup: false,
      channels: [
        { ...FIXTURE, current: l.fixtureChannelId || null },
        { ...STANDINGS, current: l.standingsChannelId || null },
        ...LEAGUE_CHANNEL_SETTINGS.map((s) => ({ key: s.key, label: s.label, description: s.description, current: l[s.key] ?? null })),
      ],
    });
  }
  const season = getCurrentSeason(ctx.db, guildId);
  for (const cup of season ? listCups(ctx.db, season.id).filter((c) => c.status !== "finished") : []) {
    const league = cupLeague(ctx.db, cup);
    const settings = [...CUP_CHANNEL_GROUPS.tablo.settings, ...CUP_CHANNEL_GROUPS.mac.settings];
    out.push({
      leagueId: league.id,
      categoryName: `🏆 ${CUPS[cup.kind].short} · ${up(CUPS[cup.kind].name)}`,
      isCup: true,
      channels: settings.map((s) => ({ key: s.key, label: s.label, description: s.description, current: (league[s.key] as string | null) || null })),
    });
  }
  if (ligName && !leagues.some((l) => normalizeName(l.name) === normalizeName(ligName))) {
    out.push({
      leagueId: null,
      categoryName: `🏆 ${up(ligName)}`,
      isCup: false,
      channels: [
        { ...FIXTURE, current: null },
        { ...STANDINGS, current: null },
        ...LEAGUE_CHANNEL_SETTINGS.map((s) => ({ key: s.key, label: s.label, description: s.description, current: null })),
      ],
    });
  }
  return out;
}

export function planInputFor(ctx: AppContext, guildId: string, snapshot: GuildSnapshot, ligName: string | null): PlanInput {
  const s = getGuildSettings(ctx.db, guildId);
  const guildChannelIds = Object.fromEntries(
    GUILD_CATEGORIES.flatMap((c) => c.channels).flatMap((ch) => (ch.binding.kind === "guild" ? [[ch.binding.key, s[ch.binding.key]] as const] : [])),
  ) as Record<GuildChannelKey, string | null>;
  const roleIds = Object.fromEntries(ROLE_SPECS.map((r) => [r.key, s[r.key]] as const)) as Record<RoleKey, string | null>;
  const posted = new Set<PanelKind>();
  if (s.rulesMessageId || s.rulesMessageIds) posted.add("kurallar");
  if (s.eloQueueMessageId) posted.add("eloKuyruk");
  if (s.eloLeaderboardMessageId) posted.add("eloLiderlik");
  if (s.rankedMessageId) posted.add("rankedPanel");
  if (s.rankedLeaderboardMessageId) posted.add("rankedLiderlik");
  return { snapshot, roleIds, guildChannelIds, postedPanels: posted, leagues: leagueInputs(ctx, guildId, ligName) };
}

export async function computePlan(ctx: AppContext, guild: Guild, ligName: string | null): Promise<Plan> {
  return buildPlan(planInputFor(ctx, guild.id, await takeSnapshot(guild), ligName));
}

// ---------------------------------------------------------------- Uygulama

const BOT_BITS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.ManageThreads,
];
const STAFF_ROOM_BITS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];

/** Kanal izinleri. Bot yalnızca kendi sahip olduğu izinleri yazabilir; olmayanlar atlanır. */
function overwrites(access: Access, guild: Guild, me: GuildMember, staffRoleId: string | null): OverwriteResolvable[] {
  const own = (bits: readonly bigint[]) => bits.filter((b) => me.permissions.has(b));
  const list: OverwriteResolvable[] = [];
  if (access === "staff") list.push({ id: guild.roles.everyone.id, type: OverwriteType.Role, deny: own([PermissionFlagsBits.ViewChannel]) });
  else
    list.push({
      id: guild.roles.everyone.id,
      type: OverwriteType.Role,
      deny: own([PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads]),
      allow: access === "threads" ? own([PermissionFlagsBits.SendMessagesInThreads]) : [],
    });
  if (staffRoleId) list.push({ id: staffRoleId, type: OverwriteType.Role, allow: own(access === "staff" ? STAFF_ROOM_BITS : [PermissionFlagsBits.SendMessages]) });
  list.push({ id: me.id, type: OverwriteType.Member, allow: own(BOT_BITS) });
  return list;
}

const PANEL_ORDER: readonly PanelKind[] = ["yetkili", "kurallar", "kayit", "takim", "mac", "eloKuyruk", "eloLiderlik", "rankedPanel", "rankedLiderlik"];

export const PANEL_LABEL: Record<PanelKind, string> = {
  kurallar: "kural kartı",
  kayit: "kayıt afişi + paneli",
  takim: "takım başvurusu afişi + paneli",
  mac: "maç bildir afişi + paneli",
  yetkili: "yetkili paneli",
  eloKuyruk: "ELO kuyruğu",
  eloLiderlik: "ELO liderlik tablosu",
  rankedPanel: "Ranked lobi paneli",
  rankedLiderlik: "Ranked liderlik tablosu",
};

/** Panel kanallarının afiş metinleri (kural kitabıyla aynı sayılar). */
function bannerFor(kind: PanelKind, seasonNumber: number | null): { title: string; chip?: string; lines: string[] } | null {
  if (kind === "kayit")
    return {
      title: "LİGE KAYIT",
      chip: "OYUNCU KAYDI",
      lines: [
        "Aşağıdaki Lige Kayıt Ol butonuna bas",
        "Oyun içi ismini, #ID'ni ve mevkini (GK / DEF / OS / FW) gir",
        "Oyundaki profil sayfanın ekran görüntüsünü yükle",
        "Yetkili onaylayınca kayıtlı rolün verilir, takma adın oyun içi ismin olur",
      ],
    };
  if (kind === "takim")
    return {
      title: "TAKIM BAŞVURUSU",
      ...(seasonNumber !== null ? { chip: `${seasonNumber}. SEZON` } : {}),
      lines: [
        "Başvuruyu C1 ya da C2 kaptan gönderir",
        "Takım adı, logo (PNG / JPG, en fazla 256 KB) ve kadro tek formda",
        `Kadro: C1 + C2 + ${TEAM_SIZE_MIN - 2}-${TEAM_SIZE_MAX - 2} oyuncu, herkes lige kayıtlı olmalı`,
        "Bir oyuncu sezonda yalnızca bir takımda oynar",
        "Başvurular kapanınca yetkililer onaylar, takım rolü verilir",
      ],
    };
  if (kind === "mac")
    return {
      title: "MAÇ SONUCU",
      chip: "KAPTAN BİLDİRİMİ",
      lines: [
        "Sonucu yalnızca kaptanlar (C1 / C2) bildirir",
        "Skor + iki yarının ekran görüntüsü zorunlu",
        "Rakip kaptan skoru teyit eder, yetkili onaylar",
        "Bildirim süresi 01:59'da biter, bildirilmeyen maç 0-0 sayılır",
        "Onaylanan sonuca hafta kapanana kadar itiraz edilebilir",
      ],
    };
  return null;
}

async function sendIn(guild: Guild, channelId: string, payload: Parameters<import("discord.js").TextChannel["send"]>[0]): Promise<boolean> {
  const ch = await guild.channels.fetch(channelId).catch(() => null);
  if (!ch || !ch.isTextBased() || !ch.isSendable()) return false;
  return ch.send(payload).then(() => true).catch((err: unknown) => (log.warn("Kurulum mesajı gönderilemedi", { err, channelId }), false));
}

async function postPanel(ctx: AppContext, guild: Guild, kind: PanelKind, channelId: string): Promise<string | null> {
  const seasonNumber = getCurrentSeason(ctx.db, guild.id)?.number ?? null;
  const banner = bannerFor(kind, seasonNumber);
  if (banner) {
    const png = await renderChannelBanner({ ...banner, seasonNumber }).catch((err: unknown) => (log.error("Kanal afişi çizilemedi", { err, kind }), null));
    if (png) await sendIn(guild, channelId, { files: [{ attachment: png, name: `${kind}-afis.png` }] });
  }
  const failed = `${PANEL_LABEL[kind]} atılamadı (<#${channelId}>).`;
  switch (kind) {
    case "kayit":
      return (await sendIn(guild, channelId, buildKayitPanel())) ? null : failed;
    case "takim":
      return (await sendIn(guild, channelId, buildTakimPanel(seasonNumber))) ? null : failed;
    case "mac":
      return (await sendIn(guild, channelId, buildMatchPanel())) ? null : failed;
    case "yetkili":
      return (await sendIn(guild, channelId, buildYetkiliPanel())) ? null : failed;
    case "kurallar":
      return upsertRulesCard(ctx, guild);
    case "eloKuyruk":
      return refreshRushQueue(ctx, guild);
    case "eloLiderlik":
      return refreshLeaderboard(ctx, guild, "elo");
    case "rankedPanel":
      return refreshRankedPanel(ctx, guild);
    case "rankedLiderlik":
      return refreshLeaderboard(ctx, guild, "ranked");
  }
}

export interface ApplyResult {
  readonly createdRoles: number;
  readonly adoptedRoles: number;
  readonly createdCategories: number;
  readonly createdChannels: number;
  readonly adoptedChannels: number;
  readonly panels: number;
  readonly warnings: string[];
}

export async function applyPlan(ctx: AppContext, guild: Guild, plan: Plan, actorTag: string): Promise<ApplyResult> {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const reason = `TYL kurulum (/kurulum · ${actorTag})`;
  const warnings: string[] = [];
  const r = { createdRoles: 0, adoptedRoles: 0, createdCategories: 0, createdChannels: 0, adoptedChannels: 0, panels: 0 };

  // 1) Roller: yeni roller en alta açılır (botun rolünün altında kalır; bot verebilir).
  for (const role of plan.roles) {
    if (role.action.type === "keep") continue;
    if (role.action.type === "adopt") {
      setGuildSetting(ctx.db, guild.id, role.key, role.action.id);
      r.adoptedRoles++;
      continue;
    }
    try {
      const created = await guild.roles.create({ name: role.name, colors: { primaryColor: role.color }, hoist: role.hoist, mentionable: false, reason });
      setGuildSetting(ctx.db, guild.id, role.key, created.id);
      r.createdRoles++;
    } catch (err) {
      log.error("Kurulum: rol açılamadı", { err, role: role.name });
      warnings.push(`${role.name} rolü açılamadı.`);
    }
  }
  const staffRoleId = getGuildSettings(ctx.db, guild.id).staffRoleId;

  // 2) Kategoriler ve kanallar; her kanal açılır açılmaz ayara yazılır (yarıda kalırsa tekrar çalıştırmak kaldığı yerden sürer).
  const panelChannels = new Map<PanelKind, string>();
  for (const cat of plan.categories) {
    let parentId = cat.categoryId;
    if (!parentId && cat.channels.some((c) => c.action.type === "create")) {
      try {
        const created = await guild.channels.create({
          name: cat.name,
          type: ChannelType.GuildCategory,
          permissionOverwrites: cat.staffOnly ? overwrites("staff", guild, me, staffRoleId) : [],
          reason,
        });
        parentId = created.id;
        r.createdCategories++;
      } catch (err) {
        log.error("Kurulum: kategori açılamadı", { err, name: cat.name });
        warnings.push(`${cat.name} kategorisi açılamadı; kanalları kategorisiz açılıyor.`);
      }
    }
    for (const ch of cat.channels) {
      let id: string | null = ch.action.type === "create" ? null : ch.action.id;
      if (ch.action.type === "create") {
        try {
          const created = await guild.channels.create({
            name: ch.name,
            type: ChannelType.GuildText,
            topic: ch.topic.slice(0, 1024),
            ...(parentId ? { parent: parentId } : {}),
            permissionOverwrites: overwrites(ch.access, guild, me, staffRoleId),
            reason,
          });
          id = created.id;
          r.createdChannels++;
        } catch (err) {
          log.error("Kurulum: kanal açılamadı", { err, name: ch.name });
          warnings.push(`${ch.name} kanalı açılamadı.`);
          continue;
        }
      } else if (ch.action.type === "adopt") r.adoptedChannels++;

      if (id && ch.action.type !== "keep") {
        if (ch.binding.kind === "guild") setGuildSetting(ctx.db, guild.id, ch.binding.key, id);
        else if (ch.binding.kind === "league") setLeagueChannels(ctx.db, ch.binding.leagueId, { [ch.binding.key as LeagueChannelKey]: id });
      }
      if (id && ch.panel && ch.postPanel) panelChannels.set(ch.panel, id);
    }
  }

  // 3) Paneller ve sabit görseller (ayarlar yazıldıktan sonra; ELO/Ranked/kural kartı kanalı ayardan okur).
  for (const kind of PANEL_ORDER) {
    const channelId = panelChannels.get(kind);
    if (!channelId) continue;
    try {
      const warning = await postPanel(ctx, guild, kind, channelId);
      if (warning) warnings.push(warning);
      else r.panels++;
    } catch (err) {
      log.error("Kurulum: panel atılamadı", { err, kind });
      warnings.push(`${PANEL_LABEL[kind]} atılamadı.`);
    }
  }

  log.info("Sunucu kurulumu yapıldı", { guildId: guild.id, by: actorTag, ...r, warnings: warnings.length });
  return { ...r, warnings };
}
