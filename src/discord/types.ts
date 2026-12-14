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

export interface AppContext {
  readonly config: Config;
  readonly db: Database;
  readonly client: Client;
  readonly startedAt: number;
}

export interface SlashCommand {

  readonly data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: ChatInputCommandInteraction<"cached">, ctx: AppContext): Promise<void>;

  autocomplete?(interaction: AutocompleteInteraction<"cached">, ctx: AppContext): Promise<void>;
}

export interface ComponentHandler {
  readonly prefix: string;
  execute(
    interaction: MessageComponentInteraction<"cached"> | ModalSubmitInteraction<"cached">,
    ctx: AppContext,
  ): Promise<void>;
}

