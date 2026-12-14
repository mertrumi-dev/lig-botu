import type { SettingKey } from "../db/settings.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import {
  desiredOverwrites,
  missingOverwrites,
  type Audience,
  type CurrentOverwrite,
  type OverwriteSpec,
  type PermTargets,
} from "./perms.ts";

export type RoleKey = Extract<SettingKey, "staffRoleId" | "registeredRoleId" | "captainRoleId" | "scrimRoleId">;
export type GuildChannelKey = Extract<
  SettingKey,
  | "staffChannelId" | "logChannelId" | "idChannelId" | "rulesChannelId"
  | "eloQueueChannelId" | "eloMatchChannelId" | "eloResultsChannelId" | "eloLeaderboardChannelId"
  | "rankedChannelId" | "rankedMatchChannelId" | "rankedResultsChannelId" | "rankedLeaderboardChannelId" | "scrimChannelId" | "scrimChatChannelId"
>;

export type Access = "readonly" | "threads" | "chat" | "staff";

export type PanelKind = "kurallar" | "kayit" | "takim" | "yetkili" | "eloKuyruk" | "eloLiderlik" | "rankedPanel" | "rankedLiderlik" | "hazirlikPanel";

export type Binding =
  | { readonly kind: "guild"; readonly key: GuildChannelKey }
  | { readonly kind: "league"; readonly leagueId: number; readonly key: string }
  | { readonly kind: "none" };

export type Action = { readonly type: "keep";
readonly id: string } | { readonly type: "adopt";
readonly id: string } | { readonly type: "create" };

export interface ChannelSpec {
  readonly name: string;

  readonly aliases?: readonly string[];
  readonly topic: string;
  readonly access: Access;
  readonly binding: Binding;
  readonly panel?: PanelKind;

  readonly keepExistingPerms?: boolean;
}

export interface CategorySpec {
  readonly name: string;

  readonly matchWords?: readonly string[];
  readonly staffOnly: boolean;

  readonly audience: Audience;
  readonly channels: readonly ChannelSpec[];
}

export interface RoleSpec {
  readonly key: RoleKey;

  readonly name: string;

  readonly ayar: string;

  readonly create?: boolean;
}

export type RoleAction =
  | { readonly type: "keep"; readonly id: string }
  | { readonly type: "adopt"; readonly id: string }
  | { readonly type: "create" }
  | { readonly type: "missing" };

export interface PlannedChannel extends ChannelSpec {
  readonly action: Action;

  readonly postPanel: boolean;
  readonly audience: Audience;

  readonly permChanges: readonly OverwriteSpec[];
}

export interface PlannedCategory {
  readonly name: string;
  readonly staffOnly: boolean;

  readonly categoryId: string | null;

  readonly categoryPerms: readonly OverwriteSpec[];
  readonly channels: readonly PlannedChannel[];
}

export interface PlannedRole extends RoleSpec {
  readonly action: RoleAction;
}

export interface Plan {
  readonly roles: readonly PlannedRole[];
  readonly categories: readonly PlannedCategory[];

  readonly teamIcons?: readonly TeamIconTodo[];
}

export interface TeamIconTodo {
  readonly teamId: number;
  readonly teamName: string;
  readonly roleId: string;
  readonly logoPath: string;
}

export function teamIconTodos(
  teams: ReadonlyArray<{ readonly id: number;
  readonly name: string;
  readonly roleId: string | null;
  readonly logoPath: string }>,
  roles: GuildSnapshot["roles"],
  roleIconsEnabled: boolean,
): TeamIconTodo[] {
  if (!roleIconsEnabled) return [];
  const out: TeamIconTodo[] = [];
  for (const t of teams) {
    const role = t.roleId ? roles.find((r) => r.id === t.roleId) : undefined;
    if (!role || role.hasIcon !== false || !t.logoPath) continue;
    out.push({ teamId: t.id, teamName: t.name, roleId: role.id, logoPath: t.logoPath });
  }
  return out;
}

export interface GuildSnapshot {

  readonly roles: ReadonlyArray<{ readonly id: string;
  readonly name: string;
  readonly hasIcon?: boolean }>;
  readonly channels: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly type: "text" | "category" | "other";
    readonly parentId: string | null;
    readonly overwrites?: readonly CurrentOverwrite[];
  }>;
}

export const ROLE_SPECS: readonly RoleSpec[] = [
  { key: "staffRoleId", name: "Yetkili", ayar: "/ayar yetkili-rol" },
  { key: "captainRoleId", name: "Kaptan", ayar: "/ayar kaptan-rol" },
  { key: "registeredRoleId", name: "Kayıtlı Oyuncu", ayar: "/ayar kayitli-rol" },
  { key: "scrimRoleId", name: "TYL HZ", ayar: "/ayar hazirlik-rol", create: true },
];

const guild = (key: GuildChannelKey): Binding => ({ kind: "guild", key });
const NONE: Binding = { kind: "none" };

const ALL_GUILD_CATEGORIES: readonly CategorySpec[] = [
  {
    name: "⚛ | Önemli",
    audience: "public",
    staffOnly: false,
    channels: [
      { name: "⚛・lig・kuralları", aliases: ["kurallar"], topic: "TYL kuralları (bot tarafından güncellenen kural kartı).", access: "readonly", binding: guild("rulesChannelId"), panel: "kurallar" },
    ],
  },
  {
    name: "⚛ | Başvuru",
    audience: "public",
    staffOnly: false,
    channels: [
      { name: "⚛・takım・başvuruları", aliases: ["takım başvuru"], topic: "Sezonun takım başvuruları (yalnızca C1/C2 kaptan).", access: "readonly", binding: NONE, panel: "takim" },
      { name: "⚛・lige・kayıt・ol", aliases: ["kayıt"], topic: "Lige kayıt ol: oyun içi isim, #ID, mevki ve profil ekran görüntüsü.", access: "readonly", binding: NONE, panel: "kayit" },
    ],
  },
  {
    name: "⚛ | Üst Yetkili",
    audience: "staff",
    staffOnly: true,
    channels: [
      { name: "♛・bot・paneli", aliases: ["yetkili paneli"], topic: "Yetkili paneli (butonlar).", access: "staff", binding: NONE, panel: "yetkili" },
      { name: "♛・bot・yetkili", aliases: ["yetkili"], topic: "Kayıt ve takım başvuruları onaya buraya düşer; hükmen birikimi kartları.", access: "staff", binding: guild("staffChannelId") },
      { name: "♛・bot・log", topic: "Yetkililerin bot üzerindeki her işleminin kaydı.", access: "staff", binding: guild("logChannelId") },
      { name: "♛・bot・id", aliases: ["oyuncu id"], topic: "Onaylanan oyuncuların isim + ID kartları.", access: "staff", binding: guild("idChannelId") },
    ],
  },
  {
    name: "⚛ | ELO",
    audience: "registered",
    staffOnly: false,
    channels: [
      { name: "🎮・elo・kuyruk", topic: "ELO kuyruğu: Kaleci / Hücum olarak gir, 8 kişi dolunca maç kurulur.", access: "readonly", binding: guild("eloQueueChannelId"), panel: "eloKuyruk" },
      { name: "⚔️・elo・maçlar", topic: "Her ELO maçı için konu: takımlar, oda bilgisi, sonuç bildirimi.", access: "threads", binding: guild("eloMatchChannelId") },
      { name: "🥅・elo・sonuçlar", topic: "Kesinleşen ELO sonuçları ve ELO cezaları.", access: "readonly", binding: guild("eloResultsChannelId") },
      { name: "📊・elo・liderlik", topic: "ELO liderlik tablosu (her maçtan sonra güncellenir).", access: "readonly", binding: guild("eloLeaderboardChannelId"), panel: "eloLiderlik" },
    ],
  },
  {
    name: "⚛ | Ranked",
    audience: "registered",
    staffOnly: false,
    channels: [
      { name: "🎯・ranked・lobi", topic: "Ranked lobileri: 1v1, 2v2, 3v3.", access: "readonly", binding: guild("rankedChannelId"), panel: "rankedPanel" },
      { name: "⚔️・ranked・maçlar", topic: "Her Ranked maçı için konu: takımlar, oda bilgisi, sonuç bildirimi.", access: "threads", binding: guild("rankedMatchChannelId") },
      { name: "🥅・ranked・sonuçlar", topic: "Kesinleşen Ranked sonuçları ve Ranked cezaları.", access: "readonly", binding: guild("rankedResultsChannelId") },
      { name: "📊・ranked・liderlik", topic: "Ranked liderlik tablosu (mod başına).", access: "readonly", binding: guild("rankedLeaderboardChannelId"), panel: "rankedLiderlik" },
    ],
  },
  {

    name: "⚛ | Hazırlık Maçı",
    matchWords: ["hazırlık", "ranked"],
    audience: "registered",
    staffOnly: false,
    channels: [
      { name: "🤝・hazırlık・maçı", aliases: ["hazırlık maçları", "hazırlık"], topic: "Hazırlık maçı: Rakip Ara ile takım adını yaz, eşleşince alt başlıkta devam edin. Puan ve sonuç yok.", access: "threads", binding: guild("scrimChannelId"), panel: "hazirlikPanel" },

      { name: "💬・hazırlık・sohbet", aliases: ["sohbet", "genel sohbet", "chat"], topic: "Hazırlık maçı sohbeti: eşleşmeler buraya da yazılır (şifre yazılmaz).", access: "chat", binding: guild("scrimChatChannelId"), keepExistingPerms: true },
    ],
  },
];

export const GUILD_CATEGORIES: readonly CategorySpec[] = ALL_GUILD_CATEGORIES.filter((c) => ELO_RANKED_ACTIVE || (c.name !== "⚛ | ELO" && c.name !== "⚛ | Ranked"));

export const LEAGUE_CHANNEL_NAMES: Readonly<Record<string, { readonly name: string;
readonly aliases?: readonly string[];
readonly access: Access }>> = {
  fixtureChannelId: { name: "🗓️・fikstür", access: "readonly" },
  standingsChannelId: { name: "📊・liderlik・tablosu", aliases: ["puan durumu"], access: "readonly" },
  resultReviewChannelId: { name: "✪・maç・sonuç・onay", aliases: ["sonuç onay"], access: "threads" },
  resultsChannelId: { name: "🥅・maç・sonuçları", access: "readonly" },
  scheduleChannelId: { name: "⏰・saat・ayarlama", access: "threads" },
  dailyMatchesChannelId: { name: "🏟️・günün・maçları", access: "readonly" },
  announceChannelId: { name: "⚛・lig・duyuru", aliases: ["duyuru"], access: "readonly" },
  kingsChannelId: { name: "👑・krallık", access: "readonly" },
  potwChannelId: { name: "🗽・haftanın・oyuncusu", access: "readonly" },
  totwChannelId: { name: "🎗️・haftanın・takımı", access: "readonly" },
  transferChannelId: { name: "☆・transfer", aliases: ["transferler"], access: "readonly" },
  releaseChannelId: { name: "☆・fesih", aliases: ["fesh", "fesihler"], access: "readonly" },
  forfeitRightsChannelId: { name: "🗓️・hükmen・hakları", access: "readonly" },
  postponeRightsChannelId: { name: "🗓️・erteleme・hakları", access: "readonly" },
};

export const CUP_CHANNEL_NAME_OVERRIDES: Readonly<Record<string, { readonly name: string;
readonly aliases: readonly string[] }>> = {
  standingsChannelId: { name: "📌・gruplar", aliases: ["grup tablosu"] },
};

export function slugFromLabel(label: string): string {
  return label
    .replace(/\(.*?\)/g, "")
    .replace(/(^|\s)kanalı(?=\s|$)/giu, " ")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

export interface LeagueChannelInput {
  readonly key: string;
  readonly label: string;
  readonly description: string;

  readonly current: string | null;
}

export interface LeagueInput {

  readonly leagueId: number | null;

  readonly categoryName: string;

  readonly categoryWords: readonly string[];
  readonly isCup: boolean;
  readonly channels: readonly LeagueChannelInput[];
}

export function leagueCategorySpec(input: LeagueInput): CategorySpec {
  return {
    name: input.categoryName,
    staffOnly: false,
    audience: "registered",
    matchWords: input.categoryWords,
    channels: input.channels.map((c) => {
      const known = (input.isCup ? CUP_CHANNEL_NAME_OVERRIDES[c.key] : undefined) ?? LEAGUE_CHANNEL_NAMES[c.key];
      const name = known?.name ?? `📌・${slugFromLabel(c.label).replace(/-/g, "・")}`;
      const binding: Binding = input.leagueId === null ? NONE : { kind: "league", leagueId: input.leagueId, key: c.key };
      return { name, aliases: known?.aliases ?? [], topic: c.description, access: LEAGUE_CHANNEL_NAMES[c.key]?.access ?? "readonly", binding };
    }),
  };
}

export function normalizeName(name: string): string {
  return name.normalize("NFC").toLocaleLowerCase("tr-TR").replace(/[^\p{L}\p{N}]+/gu, "");
}

export interface PlanInput {
  readonly snapshot: GuildSnapshot;

  readonly roleIds: Readonly<Record<RoleKey, string | null>>;

  readonly guildChannelIds: Readonly<Record<GuildChannelKey, string | null>>;

  readonly postedPanels: ReadonlySet<PanelKind>;

  readonly leagues: readonly LeagueInput[];

  readonly perm: Omit<PermTargets, "registeredRoleId" | "staffRoleId"> | null;
}

const STORED_PANELS: ReadonlySet<PanelKind> = new Set(["kurallar", "eloKuyruk", "eloLiderlik", "rankedPanel", "rankedLiderlik", "hazirlikPanel"]);

function findCategory(snapshot: GuildSnapshot, cat: CategorySpec): GuildSnapshot["channels"][number] | null {
  const cats = snapshot.channels.filter((c) => c.type === "category");
  const words = (cat.matchWords ?? []).map(normalizeName).filter((w) => w.length > 0);
  return (
    cats.find((c) => normalizeName(c.name) === normalizeName(cat.name)) ??
    cats.find((c) => words.some((w) => normalizeName(c.name).includes(w))) ??
    null
  );
}

export function buildPlan(input: PlanInput): Plan {
  const { snapshot } = input;
  const roleById = new Set(snapshot.roles.map((r) => r.id));
  const textById = new Set(snapshot.channels.filter((c) => c.type === "text").map((c) => c.id));
  const usedRoles = new Set<string>();
  const usedChannels = new Set<string>();

  const roles: PlannedRole[] = ROLE_SPECS.map((spec) => {
    const current = input.roleIds[spec.key];
    if (current && roleById.has(current)) {
      usedRoles.add(current);
      return { ...spec, action: { type: "keep", id: current } };
    }
    const match = snapshot.roles.find((r) => !usedRoles.has(r.id) && normalizeName(r.name) === normalizeName(spec.name));
    if (match) {
      usedRoles.add(match.id);
      return { ...spec, action: { type: "adopt", id: match.id } };
    }
    return { ...spec, action: { type: spec.create ? "create" : "missing" } };
  });

  const roleId = (key: RoleKey): string | null => {
    const a = roles.find((r) => r.key === key)!.action;
    return a.type === "keep" || a.type === "adopt" ? a.id : null;
  };
  const targets: PermTargets | null = input.perm ? { ...input.perm, registeredRoleId: roleId("registeredRoleId"), staffRoleId: roleId("staffRoleId") } : null;

  const currentOf = (b: Binding, leagueCurrent: ReadonlyMap<string, string | null>): string | null => {
    if (b.kind === "guild") return input.guildChannelIds[b.key];
    if (b.kind === "league") return leagueCurrent.get(b.key) ?? null;
    return null;
  };

  const allSpecs: Array<{ cat: CategorySpec;
  scoped: boolean;
  leagueCurrent: ReadonlyMap<string, string | null> }> = [
    ...GUILD_CATEGORIES.map((cat) => ({ cat, scoped: false, leagueCurrent: new Map<string, string | null>() })),
    ...input.leagues.map((l) => ({ cat: leagueCategorySpec(l), scoped: true, leagueCurrent: new Map(l.channels.map((c) => [c.key, c.current] as const)) })),
  ];
  for (const { cat, leagueCurrent } of allSpecs) {
    for (const ch of cat.channels) {
      const current = currentOf(ch.binding, leagueCurrent);
      if (current && textById.has(current)) usedChannels.add(current);
    }
  }

  const categories: PlannedCategory[] = allSpecs.map(({ cat, scoped, leagueCurrent }) => {
    const category = findCategory(snapshot, cat);
    const channels: PlannedChannel[] = cat.channels.map((ch) => {
      const current = currentOf(ch.binding, leagueCurrent);
      let action: Action;
      if (current && textById.has(current)) action = { type: "keep", id: current };
      else {
        const keys = [ch.name, ...(ch.aliases ?? [])].map(normalizeName);
        const free = snapshot.channels.filter((c) => c.type === "text" && !usedChannels.has(c.id));
        const exact = free.filter((c) => keys.includes(normalizeName(c.name)));
        const inCategory = category === null ? [] : free.filter((c) => c.parentId === category.id);
        let match: (typeof free)[number] | undefined;
        if (!scoped) {

          match = exact.find((c) => category !== null && c.parentId === category.id) ?? exact[0];
        } else {

          match =
            inCategory.find((c) => keys.includes(normalizeName(c.name))) ??
            inCategory.find((c) => keys.some((k) => normalizeName(c.name).endsWith(k))) ??
            (exact.length === 1 ? exact[0] : undefined);
        }
        if (match) {
          usedChannels.add(match.id);

          action = ch.binding.kind === "none" ? { type: "keep", id: match.id } : { type: "adopt", id: match.id };
        } else action = { type: "create" };
      }
      const postPanel = ch.panel !== undefined && (STORED_PANELS.has(ch.panel) ? !input.postedPanels.has(ch.panel) : action.type === "create");
      let permChanges: readonly OverwriteSpec[] = [];
      if (targets) {
        const desired = desiredOverwrites(cat.audience, ch.access, targets);
        if (action.type === "create") permChanges = desired;
        else if (!ch.keepExistingPerms) permChanges = missingOverwrites(desired, snapshot.channels.find((c) => c.id === action.id)?.overwrites ?? []);
      }
      return { ...ch, action, postPanel, audience: cat.audience, permChanges };
    });
    const categoryPerms = targets && !category ? desiredOverwrites(cat.audience, "readonly", targets) : [];
    return { name: cat.name, staffOnly: cat.staffOnly, categoryId: category?.id ?? null, categoryPerms, channels };
  });

  return { roles, categories };
}

export interface PlanCounts {
  readonly missingRoles: number;
  readonly createRoles: number;
  readonly adoptRoles: number;
  readonly createChannels: number;
  readonly adoptChannels: number;
  readonly keepChannels: number;
  readonly createCategories: number;
  readonly panels: number;

  readonly permChannels: number;

  readonly teamIcons: number;
}

export function countPlan(plan: Plan): PlanCounts {
  const chans = plan.categories.flatMap((c) => c.channels);
  return {
    missingRoles: plan.roles.filter((r) => r.action.type === "missing").length,
    createRoles: plan.roles.filter((r) => r.action.type === "create").length,
    adoptRoles: plan.roles.filter((r) => r.action.type === "adopt").length,
    createChannels: chans.filter((c) => c.action.type === "create").length,
    adoptChannels: chans.filter((c) => c.action.type === "adopt").length,
    keepChannels: chans.filter((c) => c.action.type === "keep").length,
    createCategories: plan.categories.filter((c) => c.categoryId === null && c.channels.some((ch) => ch.action.type === "create")).length,
    panels: chans.filter((c) => c.postPanel).length,
    permChannels: chans.filter((c) => c.action.type !== "create" && c.permChanges.length > 0).length,
    teamIcons: plan.teamIcons?.length ?? 0,
  };
}

export function hasWork(plan: Plan): boolean {
  const n = countPlan(plan);
  return n.adoptRoles + n.createRoles + n.createChannels + n.adoptChannels + n.panels + n.permChannels + n.teamIcons > 0;
}

