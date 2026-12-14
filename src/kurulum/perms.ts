import { PermissionFlagsBits } from "discord.js";
import type { Access } from "./plan.ts";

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

  readonly registeredRoleId: string | null;
  readonly staffRoleId: string | null;
  readonly botId: string;

  readonly botIsAdmin: boolean;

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

export function everyoneLast(changes: readonly OverwriteSpec[], everyoneId: string): OverwriteSpec[] {
  return [...changes].sort((a, b) => Number(a.id === everyoneId) - Number(b.id === everyoneId));
}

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

