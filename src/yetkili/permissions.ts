// Bot yetkileri kataloğu. Yetkiler kişiye verilir (role değil); ana yönetici hepsine sahiptir.
// Yeni yetki eklemek: PERMISSIONS'a bir satır ekle. Panel formu, yetkili listesi ve kontroller bu listeyi kullanır.
//   ana-yonetici: yalnızca sunucu sahibi verir (/ayar ana-yonetici). Yetki dağıtabilir; tüm yetkileri kapsar.

export const MAIN_ADMIN = "ana-yonetici";

export const PERMISSIONS = {
  "oyuncu-duzenle": { emoji: "🪪", label: "Oyuncu isim/ID güncelleme" },
  "takim-duzenle": { emoji: "👥", label: "Takım kadrosu düzenleme" },
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS: readonly Permission[] = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value);
}

/** Yetkinin insan okur adı ("👥 Takım kadrosu düzenleme"). Bilinmeyen anahtar olduğu gibi döner. */
export function permissionLabel(key: string): string {
  if (key === MAIN_ADMIN) return "👑 Ana yönetici";
  return isPermission(key) ? `${PERMISSIONS[key].emoji} ${PERMISSIONS[key].label}` : key;
}
