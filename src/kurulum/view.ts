// Kurulum önizlemesi ve sonuç kartı (yetkili cevabı; yazılı, kişiye özel).

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type EmbedBuilder } from "discord.js";
import { ui, withWarnings } from "../discord/ui.ts";
import type { ApplyResult } from "./apply.ts";
import { PANEL_LABEL } from "./apply.ts";
import { AUDIENCE_LABEL } from "./perms.ts";
import { countPlan, hasWork, type Action, type Plan } from "./plan.ts";

export const KURULUM_IDS = {
  /** Önizlemedeki onay; henüz oluşturulmamış ligin adı customId'de taşınır ("kurulum:onay:1. Lig"). */
  confirm: (ligName: string | null) => `kurulum:onay${ligName ? `:${ligName}` : ""}`,
  cancel: "kurulum:iptal",
} as const;

/** "kurulum:onay:1. Lig" → "1. Lig" (ad ":" içerebilir). */
export function ligNameFromCustomId(customId: string): string | null {
  const parts = customId.split(":");
  return parts.length > 2 ? parts.slice(2).join(":") : null;
}

const ICON: Record<Action["type"], string> = { create: "➕", adopt: "🔗", keep: "✔️" };
const FIELD_MAX = 1024;
const EMBED_BUDGET = 5500;

function clip(lines: readonly string[]): string {
  let out = "";
  for (const [i, l] of lines.entries()) {
    const rest = lines.length - i;
    if (out.length + l.length + 1 > FIELD_MAX - 30) return `${out}… (+${rest})`;
    out += (out ? "\n" : "") + l;
  }
  return out || "—";
}

export interface PreviewNotes {
  /** Henüz oluşturulmamış lig için kanallar açılıyor */
  readonly pendingLeague: string | null;
  /** Sunucuda bitmemiş lig yok ve lig adı verilmedi */
  readonly noLeague: boolean;
  /** Kayıtlı Oyuncu rolü yok (kanallar gizlenemez) */
  readonly noRegisteredRole?: boolean;
}

export function buildPreview(plan: Plan, ligName: string | null, notes: PreviewNotes) {
  const n = countPlan(plan);
  const embed = ui.info(
    "🧰 Sunucu Kurulumu",
    [
      "Aşağıdakiler yapılacak. **Hiçbir kanal ya da rol silinmez, yeniden adlandırılmaz; sunucunun rolleri açılmaz** (yalnızca bota özgü TYL HZ rolü yoksa açılır); botun ayarında olmayan bir kanal/rol aynı adla zaten varsa ona bağlanılır.",
      "🔒 işaretli var olan kanallarda yalnızca **@everyone, Kayıtlı Oyuncu, Yetkili ve bot** için kim görür / kim yazar izinleri değişir; başka rollerin izinlerine dokunulmaz.",
      "",
      "➕ yeni açılacak · 🔗 var olana bağlanacak · ✔️ zaten ayarlı · 🔒 izinleri ayarlanacak · 🖼️ panel / görsel atılacak",
      "",
      `**Özet:** ${n.adoptRoles} role bağlanma${n.createRoles > 0 ? `, ${n.createRoles} yeni rol` : ""} · ${n.createCategories} yeni kategori · ${n.createChannels} yeni kanal, ${n.adoptChannels} kanala bağlanma · ${n.permChannels} kanalın izni · ${n.panels} panel${n.teamIcons > 0 ? ` · ${n.teamIcons} takım rolüne logo` : ""}`,
    ].join("\n"),
  );

  embed.addFields({ name: "Roller", value: clip(plan.roles.map((r) => (r.action.type === "missing" ? `⚠️ ${r.name}: bulunamadı, \`${r.ayar}\` ile seç` : `${ICON[r.action.type]} ${r.name}`))) });
  if (plan.teamIcons?.length)
    embed.addFields({ name: "🎨 Takım rolleri (simgesi olmayanlara logo)", value: clip(plan.teamIcons.map((t) => `🎨 ${t.teamName}`)) });
  let budget = (embed.data.description?.length ?? 0) + 400 + (embed.data.fields?.at(-1)?.value.length ?? 0);
  let hidden = 0;
  for (const cat of plan.categories) {
    const permFix = (c: (typeof cat.channels)[number]) => c.action.type !== "create" && c.permChanges.length > 0;
    const shown = cat.channels.filter((c) => c.action.type !== "keep" || c.postPanel || permFix(c));
    const kept = cat.channels.length - shown.length;
    const lines = [
      ...shown.map((c) => `${ICON[c.action.type]} \`${c.name}\`${permFix(c) ? " · 🔒" : ""}${c.postPanel && c.panel ? ` · 🖼️ ${PANEL_LABEL[c.panel]}` : ""}`),
      ...(kept > 0 ? [`✔️ ${kept} kanal zaten ayarlı`] : []),
    ];
    const isNew = cat.categoryId === null && cat.channels.some((c) => c.action.type === "create");
    const audience = cat.channels[0]?.audience;
    const field = { name: `${cat.name}${isNew ? " · yeni kategori" : ""}${audience ? ` · ${AUDIENCE_LABEL[audience]}` : ""}`.slice(0, 256), value: clip(lines) };
    if (budget + field.name.length + field.value.length > EMBED_BUDGET || (embed.data.fields?.length ?? 0) >= 23) {
      hidden++;
      continue;
    }
    budget += field.name.length + field.value.length;
    embed.addFields(field);
  }

  const info: string[] = [
    "🔒 Lig, kupa, ELO ve Ranked kanallarını yalnızca **Kayıtlı Oyuncu** ve yetkililer görür; kurallar, kayıt ve takım başvurusu herkese açık; Üst Yetkili kanallarını yalnızca yetkililer görür. Bu kanallara yalnızca bot ve yetkililer yazar; saat ayarlama, sonuç onay ve ELO/Ranked maç konularında (thread) oyuncular da yazar.",
  ];
  if (notes.noRegisteredRole) info.push("⚠️ **Kayıtlı Oyuncu** rolü bulunamadı: lig/ELO/Ranked kanalları gizlenmez, herkese açık kalır. Önce `/ayar kayitli-rol` ile seç.");
  if (notes.pendingLeague)
    info.push(`🏆 **${notes.pendingLeague}** henüz oluşturulmadı: kanalları açılır ama lige bağlanmaz. Lig Ayarla'da fikstür ve puan kanallarını seçip ligi oluşturduktan sonra \`/kurulum\`'u tekrar çalıştır; kalan kanallar lige bağlanır.`);
  if (notes.noLeague)
    info.push("🏆 Sunucuda henüz lig yok. Ligin kanallarını açmak için `/kurulum lig:<lig adı>` yaz (ör. `1. Lig`); ligi oluşturduktan sonra `/kurulum`'u tekrar çalıştırınca kanallar lige bağlanır.");
  if (hidden > 0) info.push(`… ${hidden} kategori daha (sığmadı; kurulumda hepsi yapılır).`);
  embed.addFields({ name: "Bilgi", value: clip(info) });

  if (!hasWork(plan)) {
    return { embeds: [ui.success("Kurulum tamam", "Roller, kanallar ve paneller zaten ayarlı; yapılacak bir şey yok.").addFields(embed.data.fields!.slice(-1))], components: [] };
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(KURULUM_IDS.confirm(ligName)).setLabel("Onayla").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(KURULUM_IDS.cancel).setLabel("Vazgeç").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

export function buildResult(r: ApplyResult): { embeds: EmbedBuilder[]; components: [] } {
  const embed = ui.success(
    "Sunucu kuruldu",
    [
      `🔗 **${r.adoptedRoles}** var olan role bağlandı${r.createdRoles > 0 ? ` · ➕ **${r.createdRoles}** rol açıldı` : ""}`,
      `➕ **${r.createdCategories}** kategori, **${r.createdChannels}** kanal açıldı · 🔗 **${r.adoptedChannels}** var olan kanala bağlandı`,
      `🔒 **${r.permChannels}** var olan kanalın izinleri ayarlandı`,
      `🖼️ **${r.panels}** panel / görsel atıldı`,
      ...(r.teamIcons > 0 ? [`🎨 **${r.teamIcons}** takım rolüne logo simgesi eklendi`] : []),
      "",
      "Kontrol için `/durum` yazabilirsin. Eksik kalan bir şey olursa `/kurulum`'u tekrar çalıştırman yeter; yalnızca eksikleri tamamlar.",
    ].join("\n"),
  );
  withWarnings(embed, r.warnings.slice(0, 15));
  return { embeds: [embed], components: [] };
}
