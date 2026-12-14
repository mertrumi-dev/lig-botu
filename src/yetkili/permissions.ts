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

export function permissionLabel(key: string): string {
  if (key === MAIN_ADMIN) return "👑 Ana yönetici";
  return isPermission(key) ? `${PERMISSIONS[key].emoji} ${PERMISSIONS[key].label}` : key;
}

