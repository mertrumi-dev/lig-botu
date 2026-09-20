// Discord katmanının ortak tipleri.

import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  Client,
  MessageComponentInteraction,
  ModalSubmitInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { Config } from "../config.ts";
import type { Database } from "../db/index.ts";

/** Tüm handler'lara verilen paylaşılan bağlam. Tek örnek; global değişken kullanılmaz. */
export interface AppContext {
  readonly config: Config;
  readonly db: Database;
  readonly client: Client;
  readonly startedAt: number;
}

export interface SlashCommand {
  /** Discord'a kaydedilecek komut tanımı (isim, açıklama, seçenekler, izinler). */
  readonly data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: ChatInputCommandInteraction<"cached">, ctx: AppContext): Promise<void>;
  /** Otomatik tamamlama (autocomplete seçenekleri olan komutlar). En fazla 25 öneri; 3 sn içinde cevap. */
  autocomplete?(interaction: AutocompleteInteraction<"cached">, ctx: AppContext): Promise<void>;
}

/**
 * Buton / menü / form (modal) işleyicisi.
 * customId "prefix:..." biçimindedir; dispatcher prefix'e göre yönlendirir.
 */
export interface ComponentHandler {
  readonly prefix: string;
  execute(
    interaction: MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">,
    ctx: AppContext,
  ): Promise<void>;
}
