// Oyuncunun Discord profil fotoğrafı (görsellerde fotoğraf olarak çizilir: /kart, /profil). Kayıttaki görsel oyun içi profil
// ekran görüntüsüdür, fotoğraf olarak kullanılmaz.

import type { Guild } from "discord.js";

const PHOTO_MAX_BYTES = 4 * 1024 * 1024;

/** Sunucu avatarı öncelikli Discord avatarı. Üye bulunamaz ya da indirilemezse null → görselde baş harfler. */
export async function discordPhoto(guild: Guild, userId: string): Promise<Buffer | null> {
  try {
    const member = await guild.members.fetch(userId);
    const res = await fetch(member.displayAvatarURL({ extension: "png", size: 512, forceStatic: true }), { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= PHOTO_MAX_BYTES ? buf : null;
  } catch {
    return null;
  }
}
