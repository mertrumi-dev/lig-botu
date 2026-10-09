// Buton / menü / form işleyicilerinin tek listesi.
// customId'ler "prefix:..." biçimindedir; dispatcher ilk ":"'ye kadar olan kısma göre eşleştirir.

import type { ComponentHandler } from "../types.ts";
import { kayitHandler } from "./kayit.ts";
import { ligHandler } from "./lig.ts";
import { takimHandler } from "./takim.ts";
import { macHandler } from "./mac.ts";
import { itirazHandler } from "./itiraz.ts";
import { kimlikHandler } from "./kimlik.ts";
import { saatHandler } from "./saat.ts";
import { transferHandler } from "./transfer.ts";
import { eloHandler } from "./elo.ts";
import { demoHandler } from "./demo.ts";
import { yetkiliHandler } from "./yetkili.ts";
import { kupaHandler } from "./kupa.ts";
import { kurulumHandler } from "./kurulum.ts";
import { hazirlikHandler } from "./hazirlik.ts";
import { turnuvaHandler } from "./turnuva.ts";
import { duyuruDmHandler } from "./duyurudm.ts";
import { kayitSilHandler } from "./kayitsil.ts";

export const componentHandlers: readonly ComponentHandler[] = [kayitHandler, takimHandler, yetkiliHandler, ligHandler, macHandler, saatHandler, itirazHandler, kimlikHandler, transferHandler, eloHandler, demoHandler, kupaHandler, kurulumHandler, hazirlikHandler, turnuvaHandler, duyuruDmHandler, kayitSilHandler];

export function buildComponentMap(): ReadonlyMap<string, ComponentHandler> {
  const map = new Map<string, ComponentHandler>();
  for (const handler of componentHandlers) {
    if (handler.prefix.includes(":")) {
      throw new Error(`Component prefix ":" içeremez: ${handler.prefix}`);
    }
    if (map.has(handler.prefix)) {
      throw new Error(`Aynı prefix ile iki component handler tanımlı: ${handler.prefix}`);
    }
    map.set(handler.prefix, handler);
  }
  return map;
}

export function customIdPrefix(customId: string): string {
  const index = customId.indexOf(":");
  return index === -1 ? customId : customId.slice(0, index);
}
