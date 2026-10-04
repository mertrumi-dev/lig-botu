import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderChannelBanner } from "../src/gorsel/afis.ts";
import {
  GUILD_CATEGORIES,
  ROLE_SPECS,
  buildPlan,
  countPlan,
  hasWork,
  leagueCategorySpec,
  normalizeName,
  slugFromLabel,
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
  categoryName: "🏆 1. LİG",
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
    ...over,
  };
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
    const id = r.action.type === "create" ? `r${++n}` : r.action.id;
    if (r.action.type === "create") roles.push({ id, name: r.name });
    roleIds[r.key] = id;
  }
  for (const cat of plan.categories) {
    let parentId = cat.categoryId;
    if (!parentId && cat.channels.some((c) => c.action.type === "create")) {
      parentId = `cat${++n}`;
      channels.push({ id: parentId, name: cat.name, type: "category", parentId: null });
    }
    for (const ch of cat.channels) {
      const id = ch.action.type === "create" ? `c${++n}` : ch.action.id;
      if (ch.action.type === "create") channels.push({ id, name: ch.name, type: "text", parentId });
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
    leagues: prev.leagues.map((l) => ({ ...l, channels: l.channels.map((c) => ({ ...c, current: leagueCurrent.get(`${l.leagueId}:${c.key}`) ?? c.current })) })),
  };
}

describe("kurulum planı", () => {
  it("boş sunucuda her rol ve kanal açılır, panellerin hepsi atılır", () => {
    const plan = buildPlan(input());
    const n = countPlan(plan);
    assert.equal(n.createRoles, ROLE_SPECS.length);
    assert.equal(n.createChannels, GUILD_CATEGORIES.flatMap((c) => c.channels).length);
    assert.equal(n.createCategories, GUILD_CATEGORIES.length);
    const panels = plan.categories.flatMap((c) => c.channels).filter((c) => c.postPanel).map((c) => c.panel);
    assert.deepEqual(new Set(panels), new Set<PanelKind>(["kurallar", "kayit", "takim", "mac", "yetkili", "eloKuyruk", "eloLiderlik", "rankedPanel", "rankedLiderlik"]));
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
      roles: [{ id: "R9", name: "Yetkili" }],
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

  it("lig kanalı yalnızca kendi kategorisinde ada göre aranır (başka ligin kanalı alınmaz)", () => {
    const snap: GuildSnapshot = {
      roles: [],
      channels: [
        { id: "C2", name: "🏆 2. LİG", type: "category", parentId: null },
        { id: "K2", name: "👑・krallık", type: "text", parentId: "C2" },
        { id: "C1", name: "🏆 1. Lig", type: "category", parentId: null },
        { id: "S1", name: "sonuç-onay", type: "text", parentId: "C1" },
      ],
    };
    const plan = buildPlan(input({ snapshot: snap, leagues: [league(7, { fixtureChannelId: "F", standingsChannelId: "P" })] }));
    const cat = plan.categories.find((c) => c.name === "🏆 1. LİG")!;
    assert.equal(cat.categoryId, "C1");
    const by = (key: string) => cat.channels.find((c) => c.binding.kind === "league" && c.binding.key === key)!;
    assert.deepEqual(by("resultReviewChannelId").action, { type: "adopt", id: "S1" });
    assert.equal(by("kingsChannelId").action.type, "create");
    // Ayardaki fikstür/puan kanalı anlık görüntüde yok (silinmiş) → açılır.
    assert.equal(by("fixtureChannelId").action.type, "create");
  });

  it("stored paneller (kural kartı, ELO, Ranked) yalnızca daha önce atılmamışsa atılır; diğer paneller yalnızca yeni kanala", () => {
    const snap: GuildSnapshot = { roles: [], channels: [{ id: "Q", name: "elo-kuyruk", type: "text", parentId: null }, { id: "Y", name: "yetkili", type: "text", parentId: null }] };
    const ids = emptyGuildIds();
    ids.eloQueueChannelId = "Q";
    ids.staffChannelId = "Y";
    const plan = buildPlan(input({ snapshot: snap, guildChannelIds: ids, postedPanels: new Set(["eloLiderlik"]) }));
    const all = plan.categories.flatMap((c) => c.channels);
    assert.equal(all.find((c) => c.panel === "eloKuyruk")!.postPanel, true, "kuyruk mesajı hiç atılmamış");
    assert.equal(all.find((c) => c.panel === "eloLiderlik")!.postPanel, false, "liderlik zaten atılmış");
    assert.equal(all.find((c) => c.panel === "yetkili")!.postPanel, false, "var olan yetkili kanalına panel tekrar atılmaz");
  });

  it("bilinmeyen lig kanal anahtarının adı etiketinden üretilir; hak kanallarının adı hazır", () => {
    assert.equal(slugFromLabel("Haftanın oyuncusu kanalı (isteğe bağlı)"), "haftanın-oyuncusu");
    const spec = leagueCategorySpec({
      leagueId: 1,
      categoryName: "🏆 1. LİG",
      isCup: false,
      channels: [
        { key: "forfeitRightsChannelId", label: "Hükmen hakları kanalı (isteğe bağlı)", description: "d", current: null },
        { key: "yeniKanalId", label: "Yeni Özellik kanalı", description: "d", current: null },
      ],
    });
    assert.deepEqual(spec.channels.map((c) => c.name), ["⚖️・hükmen-hakları", "📌・yeni-özellik"]);
  });

  it("henüz oluşturulmamış ligin kanalları açılır ama ayara bağlanmaz", () => {
    const plan = buildPlan(input({ leagues: [league(null)] }));
    const cat = plan.categories.find((c) => c.name === "🏆 1. LİG")!;
    assert.ok(cat.channels.every((c) => c.binding.kind === "none" && c.action.type === "create"));
  });

  it("ad karşılaştırması Türkçe büyük harfle uyumlu", () => {
    assert.equal(normalizeName("🏆 1. LİG"), normalizeName("1. Lig"));
    assert.equal(normalizeName("📊・Puan-Durumu"), "puandurumu");
  });
});

describe("kurulum önizlemesi", () => {
  it("embed Discord sınırlarına sığar (çok ligli sunucu) ve onay butonu lig adını taşır", () => {
    const leagues = Array.from({ length: 8 }, (_, i) => ({ ...league(i + 1), categoryName: `🏆 ${i + 1}. LİG` }));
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

describe("kanal afişi", () => {
  it("PNG çizer", async () => {
    const png = await renderChannelBanner({ title: "LİGE KAYIT", chip: "OYUNCU KAYDI", lines: ["Bir", "İki"], seasonNumber: 1 });
    assert.equal(png.subarray(1, 4).toString(), "PNG");
  });
});
