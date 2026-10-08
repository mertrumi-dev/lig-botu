// Sunucu kurulumu (/kurulum, kullanıcı isteği 2026-10-04): botun ihtiyaç duyduğu roller ve kanallar — emojili adlarla — eksikse açılır,
// botun kanal ayarları doldurulur, panellerin/sabit görsellerin atılacağı yerler belirlenir.
// Bu dosya SAF planlayıcıdır: sunucunun anlık görüntüsü + ayarlar → ne açılacak / neye bağlanacak / ne zaten ayarlı. Discord'a dokunmaz
// (uygulama `apply.ts`). Kurallar:
//   - Var olana dokunulmaz, hiçbir şey silinmez. Ayarda kayıtlı ve hâlâ duran kanal/rol "zaten ayarlı" (keep).
//   - Ayar boşsa aynı adlı (emoji/ayraç/büyük-küçük harf yok sayılır) kanal ya da rol varsa ona bağlanılır (adopt); yoksa açılır (create).
//   - Böylece komut tekrar çalıştırılabilir: ikinci çalıştırmada her şey keep/adopt çıkar.

import type { SettingKey } from "../db/settings.ts";
import { ELO_RANKED_ACTIVE } from "../elo/season.ts";
import { desiredOverwrites, missingOverwrites, type Audience, type CurrentOverwrite, type OverwriteSpec, type PermTargets } from "./perms.ts";

export type RoleKey = Extract<SettingKey, "staffRoleId" | "registeredRoleId" | "captainRoleId" | "scrimRoleId">;
export type GuildChannelKey = Extract<
  SettingKey,
  | "staffChannelId" | "logChannelId" | "idChannelId" | "rulesChannelId"
  | "eloQueueChannelId" | "eloMatchChannelId" | "eloResultsChannelId" | "eloLeaderboardChannelId"
  | "rankedChannelId" | "rankedMatchChannelId" | "rankedResultsChannelId" | "rankedLeaderboardChannelId" | "scrimChannelId" | "scrimChatChannelId"
>;

/** Kanal erişimi: readonly = herkes görür, yalnızca bot/yetkili yazar; threads = konularda herkes yazar; chat = kanalda herkes yazar
 * (sohbet); staff = yalnızca yetkililer görür. */
export type Access = "readonly" | "threads" | "chat" | "staff";

/** Kanala atılacak panel / sabit görsel. */
export type PanelKind = "kurallar" | "kayit" | "takim" | "yetkili" | "eloKuyruk" | "eloLiderlik" | "rankedPanel" | "rankedLiderlik" | "hazirlikPanel";

/** Kanalın botta hangi ayara yazılacağı. none: ayarı yok (yalnızca panel kanalı ya da henüz oluşturulmamış ligin kanalı). */
export type Binding =
  | { readonly kind: "guild"; readonly key: GuildChannelKey }
  | { readonly kind: "league"; readonly leagueId: number; readonly key: string }
  | { readonly kind: "none" };

export type Action = { readonly type: "keep"; readonly id: string } | { readonly type: "adopt"; readonly id: string } | { readonly type: "create" };

export interface ChannelSpec {
  readonly name: string;
  /** Aynı kanal sayılan başka adlar */
  readonly aliases?: readonly string[];
  readonly topic: string;
  readonly access: Access;
  readonly binding: Binding;
  readonly panel?: PanelKind;
  /** Var olan kanala bağlanınca izinlerine dokunulmaz (ör. sunucunun genel sohbeti); yalnızca yeni açılırsa izin yazılır */
  readonly keepExistingPerms?: boolean;
}

export interface CategorySpec {
  readonly name: string;
  /** Kategori adında bunlardan biri geçiyorsa aynı kategori sayılır (ör. lig adı "Yüce Lig" → "⚛ | Yüce Lig") */
  readonly matchWords?: readonly string[];
  readonly staffOnly: boolean;
  /** Kategorideki kanalları kim görür (izinler) */
  readonly audience: Audience;
  readonly channels: readonly ChannelSpec[];
}

export interface RoleSpec {
  readonly key: RoleKey;
  /** Ayar boşsa bu adla (emoji/harf farkı yok sayılır) var olan rol aranır */
  readonly name: string;
  /** Bulunamazsa hangi /ayar komutuyla seçileceği */
  readonly ayar: string;
  /** Bulunamazsa bot açar (yalnızca bota özgü yeni roller; sunucunun kendi rolleri açılmaz) */
  readonly create?: boolean;
}

/**
 * Sunucunun rolleri açılmaz (kullanıcı 2026-10-04: "rolleri var, bir düzen hakim"): ya ayarlı, ya aynı adlı role bağlanır, ya eksik
 * kalır. İstisna: `create` işaretli bota özgü rol (TYL HZ; kullanıcı 2026-10-08 "kurulum yapsın") bulunamazsa açılır.
 */
export type RoleAction =
  | { readonly type: "keep"; readonly id: string }
  | { readonly type: "adopt"; readonly id: string }
  | { readonly type: "create" }
  | { readonly type: "missing" };

export interface PlannedChannel extends ChannelSpec {
  readonly action: Action;
  /** Panel bu çalıştırmada atılacak mı */
  readonly postPanel: boolean;
  readonly audience: Audience;
  /** İzinler: yeni kanalda tamamı, var olanda yalnızca eksik olanlar (boş → zaten doğru ya da izin ayarı kapalı) */
  readonly permChanges: readonly OverwriteSpec[];
}

export interface PlannedCategory {
  readonly name: string;
  readonly staffOnly: boolean;
  /** Var olan kategori; yoksa (ve açılacak kanal varsa) açılır */
  readonly categoryId: string | null;
  /** Yeni açılacak kategorinin izinleri (var olan kategoriye dokunulmaz) */
  readonly categoryPerms: readonly OverwriteSpec[];
  readonly channels: readonly PlannedChannel[];
}

export interface PlannedRole extends RoleSpec {
  readonly action: RoleAction;
}

export interface Plan {
  readonly roles: readonly PlannedRole[];
  readonly categories: readonly PlannedCategory[];
  /** Simgesi olmayan takım rollerine logo (kullanıcı isteği 2026-10-05; yalnızca sunucuda rol simgeleri açıksa) */
  readonly teamIcons?: readonly TeamIconTodo[];
}

export interface TeamIconTodo {
  readonly teamId: number;
  readonly teamName: string;
  readonly roleId: string;
  readonly logoPath: string;
}

/**
 * Logosu rol simgesi yapılacak takımlar: bu sezonun onaylı takımlarından rolü sunucuda duran ama simgesi olmayanlar.
 * Simgesi olan role dokunulmaz (elle konmuş simge korunur). Sunucuda rol simgeleri yoksa (Boost 2 altı) boş. (saf)
 */
export function teamIconTodos(
  teams: ReadonlyArray<{ readonly id: number; readonly name: string; readonly roleId: string | null; readonly logoPath: string }>,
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
  /** hasIcon: rolde simge (resim ya da emoji) var mı; bilinmiyorsa yok sayılmaz */
  readonly roles: ReadonlyArray<{ readonly id: string; readonly name: string; readonly hasIcon?: boolean }>;
  readonly channels: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly type: "text" | "category" | "other";
    readonly parentId: string | null;
    readonly overwrites?: readonly CurrentOverwrite[];
  }>;
}

// ---------------------------------------------------------------- Katalog

export const ROLE_SPECS: readonly RoleSpec[] = [
  { key: "staffRoleId", name: "Yetkili", ayar: "/ayar yetkili-rol" },
  { key: "captainRoleId", name: "Kaptan", ayar: "/ayar kaptan-rol" },
  { key: "registeredRoleId", name: "Kayıtlı Oyuncu", ayar: "/ayar kayitli-rol" },
  { key: "scrimRoleId", name: "TYL HZ", ayar: "/ayar hazirlik-rol", create: true },
];

const guild = (key: GuildChannelKey): Binding => ({ kind: "guild", key });
const NONE: Binding = { kind: "none" };

/**
 * Sunucu geneli kategoriler. Adlar TYL sunucusunun düzenine uyar (kullanıcının kanal listesi, 2026-10-04): kategori "⚛ | Ad",
 * kanal "emoji・kelime・kelime". `aliases`: bu adlarla var olan kanal/kategori de aynı şey sayılır (ör. "♛ · bot · log").
 */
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
    // Hazırlık Maçı (2026-10-08): eskiden Ranked kategorisindeydi; o kategori duruyorsa kanal orada aranır ve kalır.
    name: "⚛ | Hazırlık Maçı",
    matchWords: ["hazırlık", "ranked"],
    audience: "registered",
    staffOnly: false,
    channels: [
      { name: "🤝・hazırlık・maçı", aliases: ["hazırlık maçları", "hazırlık"], topic: "Hazırlık maçı: Rakip Ara ile takım adını yaz, eşleşince alt başlıkta devam edin. Puan ve sonuç yok.", access: "threads", binding: guild("scrimChannelId"), panel: "hazirlikPanel" },
      // Eşleşme yazısının düştüğü sohbet: sunucuda "sohbet" adlı kanal varsa ona bağlanılır ve izinlerine dokunulmaz; yoksa açılır.
      { name: "💬・hazırlık・sohbet", aliases: ["sohbet", "genel sohbet", "chat"], topic: "Hazırlık maçı sohbeti: eşleşmeler buraya da yazılır (şifre yazılmaz).", access: "chat", binding: guild("scrimChatChannelId"), keepExistingPerms: true },
    ],
  },
];

/** Bu sezon kurulacak kategoriler: ELO ve Ranked kapalıyken (2026-10-08) onların kategorileri açılmaz / bağlanmaz. */
export const GUILD_CATEGORIES: readonly CategorySpec[] = ALL_GUILD_CATEGORIES.filter((c) => ELO_RANKED_ACTIVE || (c.name !== "⚛ | ELO" && c.name !== "⚛ | Ranked"));

/**
 * Lig / kupa kanallarının adları (TYL sunucusundaki "Yüce Lig" kategorisiyle aynı) ve erişimi. Lig kanal kataloğuna
 * (`LEAGUE_CHANNEL_SETTINGS`) yeni anahtar eklenirse burada adı yoksa etiketinden üretilir; yani yeni lig kanalları da açılır.
 */
export const LEAGUE_CHANNEL_NAMES: Readonly<Record<string, { readonly name: string; readonly aliases?: readonly string[]; readonly access: Access }>> = {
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

/** Kupada tablo kanalı grup tablosu + eleme ağacıdır. */
export const CUP_CHANNEL_NAME_OVERRIDES: Readonly<Record<string, { readonly name: string; readonly aliases: readonly string[] }>> = {
  standingsChannelId: { name: "📌・gruplar", aliases: ["grup tablosu"] },
};

/** "Haftanın oyuncusu kanalı (isteğe bağlı)" → "haftanın-oyuncusu" (kanal adı biçimi). (saf) */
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
  /** Şu an ayarlı kanal (yoksa null) */
  readonly current: string | null;
}

export interface LeagueInput {
  /** null: henüz oluşturulmamış lig (yalnızca kanallar açılır; lig formunda seçilir) */
  readonly leagueId: number | null;
  /** Kategori adı (ör. "⚛ | Yüce Lig") */
  readonly categoryName: string;
  /** Var olan kategoriyi tanımak için: adında bunlardan biri geçen kategori (lig adı; kupada "ucl") */
  readonly categoryWords: readonly string[];
  readonly isCup: boolean;
  readonly channels: readonly LeagueChannelInput[];
}

/** Lig/kupa kategorisinin kanal tanımları. (saf) */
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

// ---------------------------------------------------------------- Planlama

/** Ad karşılaştırması: emoji, ayraç, boşluk ve büyük-küçük harf yok sayılır ("📜・Kurallar" = "kurallar"). (saf) */
export function normalizeName(name: string): string {
  return name.normalize("NFC").toLocaleLowerCase("tr-TR").replace(/[^\p{L}\p{N}]+/gu, "");
}

export interface PlanInput {
  readonly snapshot: GuildSnapshot;
  /** Ayardaki rol ID'leri */
  readonly roleIds: Readonly<Record<RoleKey, string | null>>;
  /** Ayardaki sunucu geneli kanal ID'leri */
  readonly guildChannelIds: Readonly<Record<GuildChannelKey, string | null>>;
  /** Sabit mesajı zaten atılmış paneller (kural kartı, ELO kuyruğu, liderlikler, Ranked paneli) */
  readonly postedPanels: ReadonlySet<PanelKind>;
  /** Lig ve kupa kategorileri */
  readonly leagues: readonly LeagueInput[];
  /** Kanal izinleri de ayarlansın mı: @everyone, bot (rol ID'leri plandan gelir); null → izinlere dokunulmaz */
  readonly perm: Omit<PermTargets, "registeredRoleId" | "staffRoleId"> | null;
}

/** Kaydı ayrı tutulan paneller: mesaj ID'si saklandığı için kanal eskiyse de (atılmamışsa) atılır. Diğerleri yalnızca yeni kanala. */
const STORED_PANELS: ReadonlySet<PanelKind> = new Set(["kurallar", "eloKuyruk", "eloLiderlik", "rankedPanel", "rankedLiderlik", "hazirlikPanel"]);

/** Var olan kategori: adı aynı ya da adında `matchWords`'ten biri geçen ilk kategori. (saf) */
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

  // Önce ayarda kayıtlı (keep) kanallar işaretlenir ki ada göre bağlama onları başka bir ayara vermesin.
  // scoped: lig/kupa kategorisi — kanalları yalnızca kendi kategorisinde ada göre aranır (her ligde aynı adlar var).
  const allSpecs: Array<{ cat: CategorySpec; scoped: boolean; leagueCurrent: ReadonlyMap<string, string | null> }> = [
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
          // Sunucu geneli: aynı ad her yerde aranır, önce kendi kategorisinde.
          match = exact.find((c) => category !== null && c.parentId === category.id) ?? exact[0];
        } else {
          // Lig kanalı: önce kendi kategorisinde (ad sonu da yeter: "yl-fikstür" = fikstür); yoksa sunucuda TEK aynı adlı kanal
          // varsa o (ör. "Transfer İşlemleri" altındaki "transfer"); birden çok ligde aynı ad varsa hiçbiri alınmaz.
          match =
            inCategory.find((c) => keys.includes(normalizeName(c.name))) ??
            inCategory.find((c) => keys.some((k) => normalizeName(c.name).endsWith(k))) ??
            (exact.length === 1 ? exact[0] : undefined);
        }
        if (match) {
          usedChannels.add(match.id);
          // Ayarı olmayan kanal (panel kanalı, henüz oluşturulmamış ligin kanalı) zaten var demektir: yazılacak bir şey yok.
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
  /** İzinleri değişecek var olan kanallar */
  readonly permChannels: number;
  /** Logosu rol simgesi yapılacak takım rolleri */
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

/** Yapılacak bir şey var mı (yeni rol/kanal, bağlanacak ayar ya da atılacak panel). */
export function hasWork(plan: Plan): boolean {
  const n = countPlan(plan);
  return n.adoptRoles + n.createRoles + n.createChannels + n.adoptChannels + n.panels + n.permChannels + n.teamIcons > 0;
}
