// Takım başvurusu / transferle veritabanına doğrudan eklenen oyuncunun karşılanması (ayrı kayıt adımı yok, 2026-10-07).

import type { Guild } from "discord.js";
import type { Player } from "../db/players.ts";
import { getGuildSettings } from "../db/settings.ts";
import { setMemberNickname } from "../discord/nickname.ts";
import type { AppContext } from "../discord/types.ts";
import { ui } from "../discord/ui.ts";
import { log } from "../logger.ts";
import { upsertIdCard } from "./idCard.ts";
import { POSITIONS } from "./positions.ts";

/**
 * Takım başvurusu / transferle veritabanına doğrudan eklenen oyuncu (ayrı kayıt adımı yok, 2026-10-07):
 * kayıtlı rolü (ayarlıysa), takma ad = oyun içi isim, ID kanalına kart ve bilgilendirme DM'i. Sorunlar uyarı olarak döner.
 */
/** via: bilgilendirme DM'indeki ekleyen ("X, Y başvurusunda"); null ise (oyuncu kendisi kaydoldu) DM gönderilmez. */
export async function welcomeAddedPlayer(guild: Guild, ctx: AppContext, player: Player, via: string | null): Promise<string[]> {
  const settings = getGuildSettings(ctx.db, guild.id);
  const warnings: string[] = [];
  const member = await guild.members.fetch(player.discordUserId).catch(() => null);
  if (member) {
    if (settings.registeredRoleId && !member.roles.cache.has(settings.registeredRoleId)) {
      await member.roles.add(settings.registeredRoleId, `Veritabanına eklendi #${player.id}`).catch((err: unknown) => {
        log.warn("Rol verilemedi", { err, playerId: player.id, roleId: settings.registeredRoleId });
        warnings.push(`${player.gameName}: kayıtlı rolü verilemedi.`);
      });
    }
    const nicknameWarning = await setMemberNickname(member, player.gameName, `Veritabanına eklendi #${player.id}`);
    if (nicknameWarning) warnings.push(`${player.gameName}: ${nicknameWarning}`);
    if (via) await member
      .send({
        embeds: [
          ui
            .info("🪪 TYL oyuncu kaydın açıldı", `${via} seni lig veritabanına ekledi. İstatistiklerin ve profilin bu kayıtla tutulur.`)
            .addFields(
              { name: "Oyun içi isim", value: player.gameName, inline: true },
              { name: "Oyun ID", value: player.gameId, inline: true },
              { name: "Mevki", value: player.position ? POSITIONS[player.position].short : "—", inline: true },
              { name: "Bilgi yanlışsa", value: "Kayıt kanalındaki **İsim/ID Değişikliği İste** butonunu kullan ya da yetkililere yaz." },
            ),
        ],
      })
      .catch(() => log.debug("Bilgilendirme DM'i gönderilemedi (DM kapalı olabilir)", { userId: player.discordUserId }));
  } else {
    warnings.push(`${player.gameName}: sunucuda bulunamadı; rol ve takma ad verilemedi.`);
  }
  const idCardWarning = await upsertIdCard(guild, ctx, settings, player);
  if (idCardWarning) warnings.push(idCardWarning);
  return warnings;
}
