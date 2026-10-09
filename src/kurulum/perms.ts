// Kurulumun kanal izinleri (kullanıcı isteği 2026-10-05: "kim görebilir kim mesaj atar; lig kanallarını yalnızca lige kayıtlı oyuncular
// görsün"). Saf: kanalın kitlesi + erişimi → @everyone / Kayıtlı Oyuncu / Yetkili / bot için izin üzerine yazmaları (overwrite) ve
// var olan kanalda bunlardan hangilerinin eksik olduğu. Yalnızca bu dört hedefin yalnızca bu izinleri değişir; kanaldaki başka
// rollerin izinlerine ve burada adı geçmeyen izinlere dokunulmaz.

import { PermissionFlagsBits } from "discord.js";
import type { Access } from "./plan.ts";

/** Kanalı kim görür: public = herkes (görünürlüğe dokunulmaz), registered = yalnızca Kayıtlı Oyuncu (+ yetkili), staff = yalnızca yetkili. */
export type Audience = "public" | "registered" | "staff";

export type PermName = keyof typeof PermissionFlagsBits;

export interface OverwriteSpec {
  readonly id: string;
  readonly type: "role" | "member";
  readonly allow: readonly PermName[];
  readonly deny: readonly PermName[];
}

export interface PermTargets {
  readonly everyoneId: string;
  /** Kayıtlı Oyuncu rolü; yoksa "registered" kanallar herkese açık kalır (uyarılır) */
  readonly registeredRoleId: string | null;
  readonly staffRoleId: string | null;
  readonly botId: string;
  /** Bot Yönetici ise kanal izni gerekmez; bota üzerine yazma eklenmez */
  readonly botIsAdmin: boolean;
  /** Botun sunucudaki izinleri: bot yalnızca kendisinde olan izinleri yazabilir (Yönetici ise hepsi) */
  readonly botPerms: ReadonlySet<PermName> | "all";
}

export interface CurrentOverwrite {
  readonly id: string;
  readonly allow: bigint;
  readonly deny: bigint;
}

const NO_POSTING: readonly PermName[] = ["SendMessages", "CreatePublicThreads", "CreatePrivateThreads"];
const BOT: readonly PermName[] = [
  "ViewChannel", "SendMessages", "EmbedLinks", "AttachFiles", "ReadMessageHistory", "ManageMessages",
  "CreatePublicThreads", "SendMessagesInThreads", "ManageThreads",
];

/**
 * Var olan kanala yazma sırası: @everyone en sonda. Botta Yönetici izni yoksa önce "@everyone görmesin" yazılınca bot kanalı
 * göremez hale gelir; kendi izni ve rol izinleri yazılamaz (Missing Access), kanal herkesten ve bottan gizli kalırdı. (saf)
 */
export function everyoneLast(changes: readonly OverwriteSpec[], everyoneId: string): OverwriteSpec[] {
  return [...changes].sort((a, b) => Number(a.id === everyoneId) - Number(b.id === everyoneId));
}

/** Kanalın olması gereken izinleri. (saf) */
export function desiredOverwrites(audience: Audience, access: Access, t: PermTargets): OverwriteSpec[] {
  const threads: readonly PermName[] = access === "threads" ? ["SendMessagesInThreads"] : access === "chat" ? ["SendMessages", "SendMessagesInThreads"] : [];
  const noPosting = access === "chat" ? [] : NO_POSTING;
  const list: OverwriteSpec[] = [];
  const restricted = audience === "staff" || (audience === "registered" && t.registeredRoleId !== null);
  if (audience === "staff") list.push({ id: t.everyoneId, type: "role", allow: [], deny: ["ViewChannel"] });
  else if (restricted) {
    list.push({ id: t.everyoneId, type: "role", allow: [], deny: ["ViewChannel"] });
    list.push({ id: t.registeredRoleId!, type: "role", allow: ["ViewChannel", "ReadMessageHistory", ...threads], deny: noPosting });
  } else list.push({ id: t.everyoneId, type: "role", allow: threads, deny: noPosting });
  if (t.staffRoleId) list.push({ id: t.staffRoleId, type: "role", allow: ["ViewChannel", "SendMessages", "ReadMessageHistory", "EmbedLinks", "AttachFiles"], deny: [] });
  if (!t.botIsAdmin) list.push({ id: t.botId, type: "member", allow: BOT, deny: [] });
  const own = (names: readonly PermName[]) => (t.botPerms === "all" ? names : names.filter((n) => (t.botPerms as ReadonlySet<PermName>).has(n)));
  return list.map((o) => ({ ...o, allow: own(o.allow), deny: own(o.deny) })).filter((o) => o.allow.length + o.deny.length > 0);
}

/** Var olan kanalda eksik kalan izinler (yalnızca değişmesi gereken bitler). Boş dizi → kanal zaten doğru. (saf) */
export function missingOverwrites(desired: readonly OverwriteSpec[], current: readonly CurrentOverwrite[]): OverwriteSpec[] {
  const out: OverwriteSpec[] = [];
  for (const d of desired) {
    const cur = current.find((c) => c.id === d.id);
    const allow = d.allow.filter((n) => !cur || (cur.allow & PermissionFlagsBits[n]) === 0n);
    const deny = d.deny.filter((n) => !cur || (cur.deny & PermissionFlagsBits[n]) === 0n);
    if (allow.length + deny.length > 0) out.push({ ...d, allow, deny });
  }
  return out;
}

export const AUDIENCE_LABEL: Record<Audience, string> = {
  public: "herkes görür, yalnızca bot ve yetkili yazar",
  registered: "yalnızca Kayıtlı Oyuncu ve yetkili görür",
  staff: "yalnızca yetkili görür",
};
