import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { renderChannelBanner } from "../src/gorsel/afis.ts";
import { desiredOverwrites, everyoneLast, missingOverwrites, type CurrentOverwrite, type OverwriteSpec } from "../src/kurulum/perms.ts";
import {
  GUILD_CATEGORIES,
  ROLE_SPECS,
  buildPlan,
  countPlan,
  hasWork,
  leagueCategorySpec,
  normalizeName,
  slugFromLabel,
  teamIconTodos,
  type GuildChannelKey,
  type GuildSnapshot,
  type LeagueInput,
  type PanelKind,
  type Plan,
  type PlanInput,
  type RoleKey,
} from "../src/kurulum/plan.ts";
import { KURULUM_IDS, buildPreview, ligNameFromCustomId } from "../src/kurulum/view.ts";

const GUILD_KEYS = GUILD_CATEGORIES.flatMap((c) => c.channels).flatMap((ch) => (ch.binding.kind === "guild" ? [ch.binding.key] : []));
const emptyGuildIds = () => Object.fromEntries(GUILD_KEYS.map((k) => [k, null])) as Record<GuildChannelKey, string | null>;
const emptyRoleIds = () => Object.fromEntries(ROLE_SPECS.map((r) => [r.key, null])) as Record<RoleKey, string | null>;

const league = (id: number | null, current: Partial<Record<string, string>> = {}): LeagueInput => ({
  leagueId: id,
  categoryName: "⚛ | 1. Lig",
  categoryWords: ["1. Lig"],
  isCup: false,
  channels: ["fixtureChannelId", "standingsChannelId", "resultReviewChannelId", "kingsChannelId"].map((key) => ({ key, label: key, description: "d", current: current[key] ?? null })),
});

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    snapshot: { roles: [], channels: [] },
    roleIds: emptyRoleIds(),
    guildChannelIds: emptyGuildIds(),
    postedPanels: new Set(),
    leagues: [],
    perm: null,
    ...over,
  };
}

/** permissionOverwrites.edit gibi: yalnızca verilen bitler değişir. */
function applyPerms(current: readonly CurrentOverwrite[], changes: readonly OverwriteSpec[]): CurrentOverwrite[] {
  const out = current.map((c) => ({ ...c }));
  for (const o of changes) {
    let cur = out.find((c) => c.id === o.id);
    if (!cur) out.push((cur = { id: o.id, allow: 0n, deny: 0n }));
    for (const n of o.allow) { cur.allow |= PermissionFlagsBits[n]; cur.deny &= ~PermissionFlagsBits[n]; }
    for (const n of o.deny) { cur.deny |= PermissionFlagsBits[n]; cur.allow &= ~PermissionFlagsBits[n]; }
  }
  return out;
}

/** Planı "uygular": açılacakları sahte ID'lerle anlık görüntüye ve ayarlara yazar; ikinci çalıştırma için girdi döner. */
function simulate(prev: PlanInput, plan: Plan): PlanInput {
  let n = 0;
  const roles = [...prev.snapshot.roles];
  const channels = [...prev.snapshot.channels];
  const roleIds = { ...prev.roleIds };
  const guildIds = { ...prev.guildChannelIds };
  const leagueCurrent = new Map<string, string>();
  const posted = new Set(prev.postedPanels);
  for (const r of plan.roles) {
    if (r.action.type === "create") {
      const id = `r${++n}`;
      roles.push({ id, name: r.name });
      roleIds[r.key] = id;
    } else if (r.action.type !== "missing") roleIds[r.key] = r.action.id;
  }
  for (const cat of plan.categories) {
    let parentId = cat.categoryId;
    if (!parentId && cat.channels.some((c) => c.action.type === "create")) {
      parentId = `cat${++n}`;
      channels.push({ id: parentId, name: cat.name, type: "category", parentId: null });
    }
    for (const ch of cat.channels) {
      const id = ch.action.type === "create" ? `c${++n}` : ch.action.id;
      if (ch.action.type === "create") channels.push({ id, name: ch.name, type: "text", parentId, overwrites: applyPerms([], ch.permChanges) });
      else if (ch.permChanges.length > 0) {
        const i = channels.findIndex((c) => c.id === id);
        channels[i] = { ...channels[i]!, overwrites: applyPerms(channels[i]!.overwrites ?? [], ch.permChanges) };
      }
      if (ch.binding.kind === "guild") guildIds[ch.binding.key] = id;
      if (ch.binding.kind === "league") leagueCurrent.set(`${ch.binding.leagueId}:${ch.binding.key}`, id);
      if (ch.postPanel && ch.panel) posted.add(ch.panel);
    }
  }
  return {
    snapshot: { roles, channels },
    roleIds,
    guildChannelIds: guildIds,
    postedPanels: posted,
    perm: prev.perm,
    leagues: prev.leagues.map((l) => ({ ...l, channels: l.channels.map((c) => ({ ...c, current: leagueCurrent.get(`${l.leagueId}:${c.key}`) ?? c.current })) })),
  };
}

describe("kurulum planı", () => {
  it("boş sunucuda her kanal açılır, panellerin hepsi atılır; sunucu rolleri açılmaz, yalnızca TYL HZ açılır", () => {
    const plan = buildPlan(input());
    const n = countPlan(plan);
    assert.equal(n.missingRoles, ROLE_SPECS.length - 1);
    assert.equal(n.createRoles, 1);
    assert.deepEqual(plan.roles.filter((r) => r.action.type === "create").map((r) => r.name), ["TYL HZ"]);
    assert.equal(n.createChannels, GUILD_CATEGORIES.flatMap((c) => c.channels).length);
    assert.equal(n.createCategories, GUILD_CATEGORIES.length);
    const panels = plan.categories.flatMap((c) => c.channels).filter((c) => c.postPanel).map((c) => c.panel);
    // ELO ve Ranked bu sezon kapalı: kategorileri ve panelleri kurulmaz; Hazırlık Maçı kendi kategorisinde.
    assert.deepEqual(new Set(panels), new Set<PanelKind>(["kurallar", "kayit", "takim", "yetkili", "hazirlikPanel"]));
    assert.ok(!plan.categories.some((c) => c.name === "⚛ | ELO" || c.name === "⚛ | Ranked"));
  });

  it("hazırlık: TYL HZ rolü varsa ona bağlanır; sohbet kanalı varsa bağlanır ve izinlerine dokunulmaz, yoksa yazılabilir açılır", () => {
    const snap: GuildSnapshot = {
      roles: [{ id: "HZ", name: "TYL HZ" }],
      channels: [{ id: "S1", name: "💬・sohbet", type: "text", parentId: null, overwrites: [] }],
    };
    const plan = buildPlan(input({ snapshot: snap, roleIds: { ...emptyRoleIds(), registeredRoleId: null }, perm: { everyoneId: "G", botId: "B", botIsAdmin: false, botPerms: "all" as const } }));
    assert.deepEqual(plan.roles.find((r) => r.key === "scrimRoleId")!.action, { type: "adopt", id: "HZ" });
    const chat = plan.categories.flatMap((c) => c.channels).find((c) => c.binding.kind === "guild" && c.binding.key === "scrimChatChannelId")!;
    assert.deepEqual(chat.action, { type: "adopt", id: "S1" });
    assert.deepEqual(chat.permChanges, [], "sunucunun sohbetinin izinleri değişmez");

    const fresh = buildPlan(input({ snapshot: { roles: [{ id: "REG", name: "Kayıtlı Oyuncu" }], channels: [] }, perm: { everyoneId: "G", botId: "B", botIsAdmin: false, botPerms: "all" as const } })).categories.flatMap((c) => c.channels).find((c) => c.binding.kind === "guild" && c.binding.key === "scrimChatChannelId")!;
    assert.equal(fresh.action.type, "create");
    assert.ok(fresh.permChanges.length > 0);
    assert.ok(!fresh.permChanges.some((o) => o.deny.includes("SendMessages")), "yeni sohbet kanalına oyuncular yazabilir");
    assert.ok(fresh.permChanges.find((o) => o.id === "REG")!.allow.includes("SendMessages"));
  });

  it("tekrar çalıştırılabilir: uygulandıktan sonra yapılacak bir şey kalmaz", () => {
    const first = input({ leagues: [league(7)] });
    const plan = buildPlan(first);
    assert.ok(hasWork(plan));
    const second = buildPlan(simulate(first, plan));
    assert.equal(hasWork(second), false, JSON.stringify(countPlan(second)));
    assert.ok(second.categories.every((c) => c.channels.every((ch) => ch.action.type === "keep")));
  });

  it("ayarda kayıtlı ve duran kanal/rol zaten ayarlı sayılır; silinmiş olan yeniden açılır", () => {
    const snap: GuildSnapshot = { roles: [{ id: "R1", name: "Yöneticiler" }], channels: [{ id: "K1", name: "kurallar-eski", type: "text", parentId: null }] };
    const ids = emptyGuildIds();
    ids.rulesChannelId = "K1";
    ids.logChannelId = "SILINDI";
    const roleIds = emptyRoleIds();
    roleIds.staffRoleId = "R1";
    const plan = buildPlan(input({ snapshot: snap, guildChannelIds: ids, roleIds }));
    const ch = (key: string) => plan.categories.flatMap((c) => c.channels).find((c) => c.binding.kind === "guild" && c.binding.key === key)!;
    assert.deepEqual(ch("rulesChannelId").action, { type: "keep", id: "K1" });
    assert.equal(ch("logChannelId").action.type, "create");
    assert.deepEqual(plan.roles.find((r) => r.key === "staffRoleId")!.action, { type: "keep", id: "R1" });
  });

  it("aynı adlı kanal/rol varsa (emoji, ayraç, harf farkı yok sayılır) ona bağlanır", () => {
    const snap: GuildSnapshot = {
      roles: [{ id: "R9", name: "🛡️ | YETKİLİ" }],
      channels: [
        { id: "X", name: "📕┃KURALLAR", type: "text", parentId: null },
        { id: "Y", name: "kayıt", type: "text", parentId: null },
      ],
    };
    const plan = buildPlan(input({ snapshot: snap }));
    const all = plan.categories.flatMap((c) => c.channels);
    assert.deepEqual(all.find((c) => c.panel === "kurallar")!.action, { type: "adopt", id: "X" });
    // Ayarı olmayan panel kanalı zaten var: dokunulmaz, panel tekrar atılmaz.
    const kayit = all.find((c) => c.panel === "kayit")!;
    assert.deepEqual(kayit.action, { type: "keep", id: "Y" });
    assert.equal(kayit.postPanel, false);
    assert.deepEqual(plan.roles.find((r) => r.key === "staffRoleId")!.action, { type: "adopt", id: "R9" });
  });

  it("lig kanalı kendi kategorisinde aranır; sunucuda aynı adlı birden çok kanal varsa hiçbiri alınmaz", () => {
    const snap: GuildSnapshot = {
      roles: [],
      channels: [
        { id: "C2", name: "⚛ | 2. Lig", type: "category", parentId: null },
        { id: "K2", name: "👑・krallık", type: "text", parentId: "C2" },
        { id: "K3", name: "👑・krallık", type: "text", parentId: null },
        { id: "C1", name: "⚛ | 1. Lig", type: "category", parentId: null },
        { id: "S1", name: "sonuç-onay", type: "text", parentId: "C1" },
      ],
    };
    const plan = buildPlan(input({ snapshot: snap, leagues: [league(7, { fixtureChannelId: "F", standingsChannelId: "P" })] }));
    const cat = plan.categories.find((c) => c.name === "⚛ | 1. Lig")!;
    assert.equal(cat.categoryId, "C1");
    const by = (key: string) => cat.channels.find((c) => c.binding.kind === "league" && c.binding.key === key)!;
    assert.deepEqual(by("resultReviewChannelId").action, { type: "adopt", id: "S1" });
    assert.equal(by("kingsChannelId").action.type, "create");
    // Ayardaki fikstür/puan kanalı anlık görüntüde yok (silinmiş) → açılır.
    assert.equal(by("fixtureChannelId").action.type, "create");
  });

  it("stored paneller (kural kartı, hazırlık paneli) yalnızca daha önce atılmamışsa atılır; diğer paneller yalnızca yeni kanala", () => {
    const snap: GuildSnapshot = { roles: [], channels: [{ id: "H", name: "hazırlık-maçı", type: "text", parentId: null }, { id: "Y", name: "yetkili", type: "text", parentId: null }, { id: "P", name: "bot-paneli", type: "text", parentId: null }] };
    const ids = emptyGuildIds();
    ids.scrimChannelId = "H";
    ids.staffChannelId = "Y";
    const plan = buildPlan(input({ snapshot: snap, guildChannelIds: ids, postedPanels: new Set(["kurallar"]) }));
    const all = plan.categories.flatMap((c) => c.channels);
    assert.equal(all.find((c) => c.panel === "hazirlikPanel")!.postPanel, true, "hazırlık paneli hiç atılmamış");
    assert.equal(all.find((c) => c.panel === "kurallar")!.postPanel, false, "kural kartı zaten atılmış");
    assert.equal(all.find((c) => c.panel === "yetkili")!.postPanel, false, "var olan yetkili kanalına panel tekrar atılmaz");
  });

  it("bilinmeyen lig kanal anahtarının adı etiketinden üretilir; hak kanallarının adı hazır", () => {
    assert.equal(slugFromLabel("Haftanın oyuncusu kanalı (isteğe bağlı)"), "haftanın-oyuncusu");
    const spec = leagueCategorySpec({
      leagueId: 1,
      categoryName: "⚛ | 1. Lig",
      categoryWords: ["1. Lig"],
      isCup: false,
      channels: [
        { key: "forfeitRightsChannelId", label: "Hükmen hakları kanalı (isteğe bağlı)", description: "d", current: null },
        { key: "yeniKanalId", label: "Yeni Özellik kanalı", description: "d", current: null },
      ],
    });
    assert.deepEqual(spec.channels.map((c) => c.name), ["🗓️・hükmen・hakları", "📌・yeni・özellik"]);
  });

  it("henüz oluşturulmamış ligin kanalları açılır ama ayara bağlanmaz", () => {
    const plan = buildPlan(input({ leagues: [league(null)] }));
    const cat = plan.categories.find((c) => c.name === "⚛ | 1. Lig")!;
    assert.ok(cat.channels.every((c) => c.binding.kind === "none" && c.action.type === "create"));
  });

  it("ad karşılaştırması Türkçe büyük harfle uyumlu", () => {
    assert.equal(normalizeName("🏆 1. LİG"), normalizeName("1. Lig"));
    assert.equal(normalizeName("📊・Puan-Durumu"), "puandurumu");
  });
});

describe("TYL sunucusunun gerçek düzeni (kullanıcının kanal listesi, 2026-10-04)", () => {
  let n = 0;
  const cat = (name: string) => ({ id: `cat${++n}`, name, type: "category" as const, parentId: null });
  const text = (parent: { id: string } | null, name: string) => ({ id: `ch${++n}`, name, type: "text" as const, parentId: parent?.id ?? null });
  const onemli = cat("⚛ | Önemli"), ust = cat("⚛ | Üst Yetkili"), destek = cat("⚛ | Destek"), tr = cat("⚛ | Transfer İşlemleri");
  const basvuru = cat("⚛ | Başvuru"), kayitCat = cat("⚛ · Kayıt"), yuce = cat("⚛ | Yüce Lig"), ucl = cat("⚛ | Ucl & Uel"), onur = cat("⚛ | Onur Kupası"), loglar = cat("📜⚛ | Loglar");
  const chans = [
    onemli, ust, destek, tr, basvuru, kayitCat, yuce, ucl, onur, loglar,
    text(ust, "♛ · bot · paneli"), text(ust, "♛ · bot · yetkili"), text(ust, "♛ · bot · log"), text(ust, "♛ · bot · id"),
    text(kayitCat, "✧ · kayıt ·"), text(kayitCat, "kayıt-kural"),
    text(onemli, "⚛ · duyurular"), text(onemli, "⚛ · sunucu · kuralları"), text(onemli, "⚛ · lig · kuralları"),
    text(destek, "✪ · ticket"), text(destek, "✪ · maç-sonuç-onay"),
    text(tr, "☆ · transfer"), text(tr, "☆ · fesh"),
    text(basvuru, "⚛ · takım · başvuruları"), text(basvuru, "⚛ · lige · kayıt · ol"),
    ...["⚛ · lig · duyuru", "🗓️ · yl-fikstür", "🏟️ · günün · maçları", "⏰ · saat · ayarlama", "📊 · liderlik · tablosu", "🥅 · maç · sonuçları",
      "🗽 · haftanın · oyuncusu", "🎗️ · haftanın · takımı", "👑 · krallık", "🗓️ · erteleme · hakları", "🗓️ · hükmen · hakları"].map((x) => text(yuce, x)),
    ...["📌 · gruplar", "🗓️ · fikstür", "🏟️ · günün · maçları", "⏰ · saat · ayarlama", "🥅 · maç · sonuçları", "👑 · krallık"].map((x) => text(ucl, x)),
    ...["🗓️ · fikstür", "🏟️ · günün · maçları", "⏰ · saat · ayarlama"].map((x) => text(onur, x)),
    text(loglar, "⚛ · kayıt · log"),
  ];
  const byName = (name: string) => chans.find((c) => c.name === name)!.id;
  const keys = ["fixtureChannelId", "standingsChannelId", "resultReviewChannelId", "resultsChannelId", "scheduleChannelId", "dailyMatchesChannelId", "announceChannelId", "kingsChannelId", "potwChannelId", "totwChannelId", "transferChannelId", "releaseChannelId"];
  const yuceLig: LeagueInput = { leagueId: 1, categoryName: "⚛ | Yüce Lig", categoryWords: ["Yüce Lig"], isCup: false, channels: keys.map((key) => ({ key, label: key, description: "d", current: null })) };
  const plan = buildPlan(input({ snapshot: { roles: [], channels: chans }, leagues: [yuceLig] }));
  const all = plan.categories.flatMap((c) => c.channels);
  const g = (key: string) => all.find((c) => c.binding.kind === "guild" && c.binding.key === key)!.action;
  const l = (key: string) => all.find((c) => c.binding.kind === "league" && c.binding.key === key)!.action;

  it("ayarlar boş olsa bile mevcut kanalları tanır", () => {
    assert.deepEqual(g("rulesChannelId"), { type: "adopt", id: byName("⚛ · lig · kuralları") });
    assert.deepEqual(g("staffChannelId"), { type: "adopt", id: byName("♛ · bot · yetkili") });
    assert.deepEqual(g("logChannelId"), { type: "adopt", id: byName("♛ · bot · log") });
    assert.deepEqual(g("idChannelId"), { type: "adopt", id: byName("♛ · bot · id") });
    assert.deepEqual(all.find((c) => c.panel === "kayit")!.action, { type: "keep", id: byName("⚛ · lige · kayıt · ol") });
    assert.deepEqual(all.find((c) => c.panel === "takim")!.action, { type: "keep", id: byName("⚛ · takım · başvuruları") });
    assert.deepEqual(all.find((c) => c.panel === "yetkili")!.action, { type: "keep", id: byName("♛ · bot · paneli") });
  });

  it("Yüce Lig kanallarının hepsi bulunur (yl-fikstür, liderlik tablosu, transfer/fesh ve sonuç onay başka kategoride)", () => {
    assert.deepEqual(l("fixtureChannelId"), { type: "adopt", id: byName("🗓️ · yl-fikstür") });
    assert.deepEqual(l("standingsChannelId"), { type: "adopt", id: byName("📊 · liderlik · tablosu") });
    assert.deepEqual(l("announceChannelId"), { type: "adopt", id: byName("⚛ · lig · duyuru") });
    assert.deepEqual(l("resultReviewChannelId"), { type: "adopt", id: byName("✪ · maç-sonuç-onay") });
    assert.deepEqual(l("transferChannelId"), { type: "adopt", id: byName("☆ · transfer") });
    assert.deepEqual(l("releaseChannelId"), { type: "adopt", id: byName("☆ · fesh") });
    assert.ok(keys.every((k) => l(k).type === "adopt"), "Yüce Lig'de yeni kanal açılmaz");
  });

  it("yalnızca hazırlık maçı kanalı yeni açılır (ELO / Ranked bu sezon kapalı)", () => {
    const created = plan.categories.filter((c) => c.channels.some((ch) => ch.action.type === "create")).map((c) => c.name);
    assert.deepEqual(created, ["⚛ | Hazırlık Maçı"]);
  });
});

describe("kurulum önizlemesi", () => {
  it("embed Discord sınırlarına sığar (çok ligli sunucu) ve onay butonu lig adını taşır", () => {
    const leagues = Array.from({ length: 8 }, (_, i) => ({ ...league(i + 1), categoryName: `⚛ | ${i + 1}. Lig`, categoryWords: [`${i + 1}. Lig`] }));
    const plan = buildPlan(input({ leagues }));
    const preview = buildPreview(plan, "1. Lig", { pendingLeague: "1. Lig", noLeague: false });
    const e = preview.embeds[0]!.toJSON();
    const total = (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.fields ?? []).reduce((s, f) => s + f.name.length + f.value.length, 0) + (e.footer?.text.length ?? 0);
    assert.ok(total <= 6000, `toplam ${total}`);
    assert.ok((e.fields ?? []).length <= 25);
    for (const f of e.fields ?? []) assert.ok(f.value.length <= 1024, f.name);
    const ids = preview.components.flatMap((r) => r.toJSON().components.map((c) => ("custom_id" in c ? c.custom_id : "")));
    assert.ok(ids.includes(KURULUM_IDS.confirm("1. Lig")));
    assert.equal(ligNameFromCustomId(KURULUM_IDS.confirm("A: B")), "A: B");
    assert.equal(ligNameFromCustomId(KURULUM_IDS.confirm(null)), null);
  });

  it("yapılacak bir şey yoksa buton gösterilmez", () => {
    const first = input();
    const second = buildPlan(simulate(first, buildPlan(first)));
    const preview = buildPreview(second, null, { pendingLeague: null, noLeague: false });
    assert.equal(preview.components.length, 0);
  });
});

describe("kanal izinleri", () => {
  const perm = { everyoneId: "G", botId: "B", botIsAdmin: false, botPerms: "all" as const };
  const ids = (roles: Record<string, string>) => ({ ...emptyRoleIds(), ...roles });

  it("lig kanalını yalnızca Kayıtlı Oyuncu ve yetkili görür; oyuncu kanala yazamaz, konuda yazar", () => {
    const d = desiredOverwrites("registered", "threads", { ...perm, registeredRoleId: "REG", staffRoleId: "STF" });
    const by = (id: string) => d.find((o) => o.id === id)!;
    assert.deepEqual(by("G").deny, ["ViewChannel"]);
    assert.ok(by("REG").allow.includes("ViewChannel") && by("REG").allow.includes("SendMessagesInThreads"));
    assert.ok(by("REG").deny.includes("SendMessages"));
    assert.ok(by("STF").allow.includes("SendMessages"));
    assert.ok(by("B").allow.includes("ManageMessages"));
  });

  it("Kayıtlı Oyuncu rolü yoksa kanal gizlenmez (herkese açık, yazılamaz)", () => {
    const d = desiredOverwrites("registered", "readonly", { ...perm, registeredRoleId: null, staffRoleId: null });
    assert.deepEqual(d.find((o) => o.id === "G")!.deny, ["SendMessages", "CreatePublicThreads", "CreatePrivateThreads"]);
  });

  it("bot yalnızca kendisinde olan izinleri yazar; Yönetici bota üzerine yazma eklenmez", () => {
    const d = desiredOverwrites("public", "readonly", { ...perm, registeredRoleId: null, staffRoleId: null, botPerms: new Set(["ViewChannel", "SendMessages"]) });
    assert.deepEqual(d.find((o) => o.id === "B")!.allow, ["ViewChannel", "SendMessages"]);
    assert.ok(!desiredOverwrites("public", "readonly", { ...perm, botIsAdmin: true, registeredRoleId: null, staffRoleId: null }).some((o) => o.id === "B"));
  });

  it("var olan kanalda @everyone izni en son yazılır (Yönetici olmayan bot önce kendini kilitlemesin)", () => {
    const d = desiredOverwrites("registered", "threads", { ...perm, registeredRoleId: "REG", staffRoleId: "STF" });
    assert.equal(d[0]!.id, "G", "plan @everyone'ı önce üretiyor; sıralama yazarken düzeltilmeli");
    const order = everyoneLast(d, "G").map((o) => o.id);
    assert.equal(order.at(-1), "G");
    assert.deepEqual(order.slice(0, -1), d.filter((o) => o.id !== "G").map((o) => o.id), "diğerlerinin sırası korunur");
    assert.deepEqual(d.map((o) => o.id)[0], "G", "girdi değişmez");
  });

  it("var olan izinler zaten doğruysa değişiklik yok; eksik bit varsa yalnızca o bit", () => {
    const d = desiredOverwrites("staff", "staff", { ...perm, botIsAdmin: true, registeredRoleId: null, staffRoleId: null });
    assert.deepEqual(missingOverwrites(d, [{ id: "G", allow: 0n, deny: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages }]), []);
    assert.deepEqual(missingOverwrites(d, [{ id: "G", allow: 0n, deny: 0n }]), [{ id: "G", type: "role", allow: [], deny: ["ViewChannel"] }]);
  });

  it("planda var olan lig kanalları 🔒 olarak çıkar, uygulandıktan sonra tekrar çıkmaz", () => {
    const snap: GuildSnapshot = {
      roles: [{ id: "REG", name: "Kayıtlı Oyuncu" }],
      channels: [{ id: "C1", name: "⚛ | 1. Lig", type: "category", parentId: null }, { id: "K", name: "👑 · krallık", type: "text", parentId: "C1", overwrites: [{ id: "X", allow: 1n, deny: 0n }] }],
    };
    const first = input({ snapshot: snap, roleIds: ids({ registeredRoleId: "REG" }), perm, leagues: [league(7)] });
    const plan = buildPlan(first);
    const krallik = plan.categories.flatMap((c) => c.channels).find((c) => c.action.type !== "create" && c.binding.kind === "league" && c.binding.key === "kingsChannelId")!;
    assert.equal(krallik.audience, "registered");
    assert.ok(krallik.permChanges.some((o) => o.id === "G" && o.deny.includes("ViewChannel")));
    assert.ok(!krallik.permChanges.some((o) => o.id === "X"), "başka rollerin izinlerine dokunulmaz");
    assert.equal(countPlan(plan).permChannels, 1);
    assert.equal(hasWork(buildPlan(simulate(first, plan))), false);
  });
});

describe("takım rolü logoları", () => {
  const teams = [
    { id: 1, name: "Simgesiz", roleId: "r1", logoPath: "logos/1.png" },
    { id: 2, name: "Simgeli", roleId: "r2", logoPath: "logos/2.png" },
    { id: 3, name: "Rolsüz", roleId: null, logoPath: "logos/3.png" },
    { id: 4, name: "Rolü silinmiş", roleId: "r4", logoPath: "logos/4.png" },
  ];
  const roles = [
    { id: "r1", name: "Simgesiz", hasIcon: false },
    { id: "r2", name: "Simgeli", hasIcon: true },
  ];

  it("yalnızca rolü duran ve simgesi olmayan takımlar; simgeli role dokunulmaz", () => {
    assert.deepEqual(teamIconTodos(teams, roles, true), [{ teamId: 1, teamName: "Simgesiz", roleId: "r1", logoPath: "logos/1.png" }]);
  });

  it("sunucuda rol simgeleri yoksa (Boost 2 altı) hiçbir şey yapılmaz", () => {
    assert.deepEqual(teamIconTodos(teams, roles, false), []);
  });

  it("simgesi bilinmeyen rol simgeli sayılır (yanlışlıkla üzerine yazılmaz)", () => {
    assert.deepEqual(teamIconTodos(teams, [{ id: "r1", name: "Simgesiz" }], true), []);
  });

  it("önizlemede görünür ve tek başına onay butonu çıkarır", () => {
    const first = input();
    const done = buildPlan(simulate(first, buildPlan(first)));
    const plan = { ...done, teamIcons: teamIconTodos(teams, roles, true) };
    assert.equal(countPlan(plan).teamIcons, 1);
    assert.ok(hasWork(plan));
    const e = buildPreview(plan, null, { pendingLeague: null, noLeague: false }).embeds[0]!.toJSON();
    assert.ok((e.fields ?? []).some((f) => f.value.includes("Simgesiz")));
  });
});

describe("kanal afişi", () => {
  it("PNG çizer", async () => {
    const png = await renderChannelBanner({ title: "LİGE KAYIT", chip: "OYUNCU KAYDI", lines: ["Bir", "İki"], seasonNumber: 1 });
    assert.equal(png.subarray(1, 4).toString(), "PNG");
  });
});
