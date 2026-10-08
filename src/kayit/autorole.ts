// Kayıtlı oyuncu rolü = veritabanında olmak (kullanıcı kararı 2026-10-08). Rol başvuru / transfer / kayıt penceresiyle
// veritabanına girerken verilir (kayit/welcome.ts). Veritabanı sıfırlamasından (migration 36) sonra bot bir kez, rolü
// veritabanında olmayan herkesten alır. Rol sahiplerini listelemek Discord'da "Server Members Intent" (ayrıcalıklı) ister;
// geliştirici panelinde kapalıysa bot yine normal açılır, temizlik intent açılana kadar bekler (her açılışta log uyarısı).

import { ApplicationFlagsBitField, Events, REST, Routes, type Guild } from "discord.js";
import type { Database } from "../db/index.ts";
import { findActiveByUser } from "../db/players.ts";
import { getGuildSettings } from "../db/settings.ts";
import type { AppContext } from "../discord/types.ts";
import { log } from "../logger.ts";

export const ROLE_RESET_TASK = "kayitli_rol_temizle";
const REASON = "Veritabanı sıfırlandı: kayıtlı oyuncu rolü yalnızca veritabanındakilerde";

/** Uygulamanın geliştirici panelinde "Server Members Intent" açık mı? Sorgu başarısızsa false (bot ayrıcalıksız açılır). */
export async function membersIntentAllowed(token: string): Promise<boolean> {
  try {
    const app = (await new REST().setToken(token).get(Routes.currentApplication())) as { flags?: number };
    const flags = new ApplicationFlagsBitField(app.flags ?? 0);
    return flags.any(["GatewayGuildMembers", "GatewayGuildMembersLimited"]);
  } catch (err) {
    log.warn("Uygulama izinleri okunamadı; üye listesi kapalı başlatılıyor", { err });
    return false;
  }
}

export function roleResetPending(db: Database): boolean {
  return db.prepare("SELECT 1 FROM maintenance_tasks WHERE name = ?").get(ROLE_RESET_TASK) !== undefined;
}

/** Rolü veritabanında (onaylı) olmayan herkesten alır. Hepsi başarılıysa true. */
export async function stripRoleFromUnregistered(ctx: AppContext, guild: Guild): Promise<boolean> {
  const roleId = getGuildSettings(ctx.db, guild.id).registeredRoleId;
  if (!roleId) return true;
  const members = await guild.members.fetch();
  const todo = [...members.values()].filter((m) => m.roles.cache.has(roleId) && findActiveByUser(ctx.db, guild.id, m.id)?.status !== "approved");
  log.info("Kayıtlı rol temizliği başladı", { guildId: guild.id, count: todo.length });
  let removed = 0;
  let failed = 0;
  for (const m of todo) {
    try {
      await m.roles.remove(roleId, REASON);
      removed += 1;
    } catch (err) {
      failed += 1;
      log.warn("Kayıtlı rol alınamadı", { err, userId: m.id, roleId });
      if (removed === 0 && failed >= 3) break; // yetki yoksa (rol botun üstünde) yüzlerce boş deneme yapılmaz
    }
  }
  log.info("Kayıtlı rol temizliği bitti", { guildId: guild.id, removed, failed, total: todo.length });
  return removed === todo.length;
}

/** Bekleyen temizlik varsa bot hazır olunca bir kez çalışır; tamamen başarılıysa iş silinir, değilse sonraki açılışta yeniden denenir. */
export function registerRoleReset(ctx: AppContext, withMembers: boolean): void {
  if (!roleResetPending(ctx.db)) return;
  if (!withMembers) {
    log.warn("Kayıtlı rol temizliği bekliyor: Discord geliştirici panelinde Server Members Intent açılmalı");
    return;
  }
  ctx.client.once(Events.ClientReady, (client) => {
    void (async () => {
      let ok = true;
      for (const guild of client.guilds.cache.values()) {
        try {
          ok = (await stripRoleFromUnregistered(ctx, guild)) && ok;
        } catch (err) {
          ok = false;
          log.warn("Kayıtlı rol temizliği yarıda kaldı", { err, guildId: guild.id });
        }
      }
      if (ok) ctx.db.prepare("DELETE FROM maintenance_tasks WHERE name = ?").run(ROLE_RESET_TASK);
    })();
  });
}
