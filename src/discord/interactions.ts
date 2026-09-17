// Merkezi interaction dispatcher.
// Tek bir "interactionCreate" listener'ı vardır; komutları isme, buton/menü/formları customId prefix'ine göre yönlendirir.
// Her hata burada yakalanır: loglanır ve kullanıcıya stack trace içermeyen kısa bir mesaj gösterilir.

import { Events, MessageFlags, type Interaction, type RepliableInteraction } from "discord.js";
import { log } from "../logger.ts";
import { buildCommandMap } from "./commands/index.ts";
import { buildComponentMap, customIdPrefix } from "./components/index.ts";
import type { AppContext, ComponentHandler, SlashCommand } from "./types.ts";

const GENERIC_ERROR = "Bir hata oluştu, işlem tamamlanamadı. Sorun sürerse yetkililere haber verin.";
const WRONG_GUILD = "Bu bot yalnızca lig sunucusunda çalışır.";

let registered = false;

/** Listener'ı yalnızca bir kez bağlar; ikinci çağrı programlama hatasıdır ve açıkça patlar. */
export function registerInteractionDispatcher(ctx: AppContext): void {
  if (registered) throw new Error("Interaction dispatcher zaten kayıtlı (çift kayıt engellendi)");
  registered = true;

  const commands = buildCommandMap();
  const components = buildComponentMap();

  ctx.client.on(Events.InteractionCreate, (interaction) => {
    void dispatch(interaction, ctx, commands, components);
  });

  log.info("Interaction dispatcher hazır", {
    commands: [...commands.keys()],
    componentPrefixes: [...components.keys()],
  });
}

async function dispatch(
  interaction: Interaction,
  ctx: AppContext,
  commands: ReadonlyMap<string, SlashCommand>,
  components: ReadonlyMap<string, ComponentHandler>,
): Promise<void> {
  // Güvenlik sınırı: yalnızca yapılandırılmış sunucudan gelen etkileşimler işlenir.
  if (!interaction.inCachedGuild() || interaction.guildId !== ctx.config.discordGuildId) {
    if (interaction.isRepliable()) await safeReply(interaction, WRONG_GUILD);
    return;
  }

  try {
    if (interaction.isChatInputCommand()) {
      const command = commands.get(interaction.commandName);
      if (!command) {
        log.warn("Bilinmeyen komut", { name: interaction.commandName, userId: interaction.user.id });
        await safeReply(interaction, "Bu komut artık mevcut değil.");
        return;
      }
      log.debug("Komut çalıştırılıyor", { name: interaction.commandName, userId: interaction.user.id });
      await command.execute(interaction, ctx);
      return;
    }

    if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
      const prefix = customIdPrefix(interaction.customId);
      const handler = components.get(prefix);
      if (!handler) {
        log.warn("Bilinmeyen component", { customId: interaction.customId, userId: interaction.user.id });
        await safeReply(interaction, "Bu buton artık geçerli değil.");
        return;
      }
      log.debug("Component işleniyor", { customId: interaction.customId, userId: interaction.user.id });
      await handler.execute(interaction, ctx);
      return;
    }

    // Autocomplete vb. şimdilik kullanılmıyor; sessizce geç.
  } catch (err) {
    log.error("Interaction işlenirken hata", {
      err,
      type: interaction.type,
      id: interaction.id,
      userId: interaction.user.id,
      name: interaction.isChatInputCommand() ? interaction.commandName : undefined,
      customId: interaction.isMessageComponent() || interaction.isModalSubmit() ? interaction.customId : undefined,
    });
    if (interaction.isRepliable()) await safeReply(interaction, GENERIC_ERROR);
  }
}

/** Interaction'ın durumuna göre (henüz cevaplanmadı / ertelendi / cevaplandı) uygun yolla, sadece kullanıcıya görünen mesaj gönderir. */
async function safeReply(interaction: RepliableInteraction, content: string): Promise<void> {
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    // Interaction süresi dolmuş (3 sn) veya zaten kapanmış olabilir; bu noktada yapılacak bir şey yok.
    log.warn("Kullanıcıya hata mesajı gönderilemedi", { err, id: interaction.id });
  }
}
