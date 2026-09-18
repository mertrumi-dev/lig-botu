// Takma ad ayarlama: kayıt onayında ve isim/ID güncellemede aynı kural, aynı uyarı metinleri.

import type { GuildMember } from "discord.js";
import { log } from "../logger.ts";

/** Takma adı ayarlar. Başarısızsa (izin, rol sırası, sunucu sahibi) kullanıcıya gösterilecek uyarı döner; hata fırlatmaz. */
export async function setMemberNickname(member: GuildMember, nickname: string, reason: string): Promise<string | null> {
  try {
    await member.setNickname(nickname, reason);
    return null;
  } catch (err) {
    log.warn("Takma ad ayarlanamadı", { err, userId: member.id });
    return member.id === member.guild.ownerId
      ? "Takma ad ayarlanamadı: sunucu sahibinin takma adını Discord kimseye değiştirtmez."
      : "Takma ad ayarlanamadı. Botun rolü oyuncunun en yüksek rolünün üstünde mi ve 'Takma Adları Yönet' izni var mı kontrol edin.";
  }
}
