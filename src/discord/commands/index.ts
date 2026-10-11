// Tüm slash komutlarının tek listesi.
// Yeni komut eklemek: dosyasını oluştur, buraya ekle. Hem dispatcher hem deploy scripti bu listeyi kullanır.

import type { SlashCommand } from "../types.ts";
import { ayar } from "./ayar.ts";
import { basvuru } from "./basvuru.ts";
import { degerler } from "./degerler.ts";
import { demo } from "./demo.ts";
import { durum } from "./durum.ts";
import { elo } from "./elo.ts";
import { rank } from "./rank.ts";
import { gecmis } from "./gecmis.ts";
import { kart } from "./kart.ts";
import { kurulum } from "./kurulum.ts";
import { oyuncular } from "./oyuncular.ts";
import { duyuruDm } from "./duyurudm.ts";
import { panel } from "./panel.ts";
import { profil } from "./profil.ts";
import { takim } from "./takim.ts";
import { ELO_RANKED_ACTIVE } from "../../elo/season.ts";
import { DUYURU_DM_ACTIVE } from "../../duyuru/dm.ts";

// /elo ve /rank: ELO ve Ranked bu sezon kapalı (2026-10-08); kayıt edilmezler, Discord'dan kalkarlar.
// /duyuru-dm: toplu DM kapalı (2026-10-09).
export const slashCommands: readonly SlashCommand[] = [durum, ayar, panel, basvuru, gecmis, profil, kart, takim, degerler, ...(ELO_RANKED_ACTIVE ? [elo, rank] : []), demo, kurulum, oyuncular, ...(DUYURU_DM_ACTIVE ? [duyuruDm] : [])];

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
