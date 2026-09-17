// Tüm slash komutlarının tek listesi.
// Yeni komut eklemek: dosyasını oluştur, buraya ekle. Hem dispatcher hem deploy scripti bu listeyi kullanır.

import type { SlashCommand } from "../types.ts";
import { durum } from "./durum.ts";

export const slashCommands: readonly SlashCommand[] = [durum];

export function buildCommandMap(): ReadonlyMap<string, SlashCommand> {
  const map = new Map<string, SlashCommand>();
  for (const command of slashCommands) {
    if (map.has(command.data.name)) {
      throw new Error(`Aynı isimde iki komut tanımlı: /${command.data.name}`);
    }
    map.set(command.data.name, command);
  }
  return map;
}
