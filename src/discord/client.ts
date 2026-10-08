// Discord istemcisi ve bağlantı yaşam döngüsü logları.
// Intent: "Guilds"; butonlar, formlar, rol/nickname işlemleri bununla çalışır. "GuildMembers" (ayrıcalıklı) yalnızca
// sıfırlama sonrası kayıtlı rol temizliği beklerken ve geliştirici panelinde açıksa eklenir (kayit/autorole.ts).

import { Client, Events, GatewayIntentBits } from "discord.js";
import { log } from "../logger.ts";

export function createClient(withMembers = false): Client {
  const client = new Client({
    intents: withMembers ? [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] : [GatewayIntentBits.Guilds],
  });

  client.once(Events.ClientReady, (ready) => {
    log.info("Discord bağlantısı hazır", {
      user: ready.user.tag,
      userId: ready.user.id,
      guilds: ready.guilds.cache.map((g) => ({ id: g.id, name: g.name })),
    });
  });

  // Yeniden bağlanma discord.js tarafından otomatik yapılır; burada yalnızca izliyoruz.
  client.on(Events.ShardDisconnect, (event, shardId) => {
    log.warn("Discord bağlantısı koptu", { shardId, code: event.code });
  });
  client.on(Events.ShardReconnecting, (shardId) => {
    log.info("Discord'a yeniden bağlanılıyor", { shardId });
  });
  client.on(Events.ShardResume, (shardId, replayedEvents) => {
    log.info("Discord bağlantısı sürdürüldü", { shardId, replayedEvents });
  });
  client.on(Events.ShardError, (err, shardId) => {
    log.error("Discord bağlantı hatası", { shardId, err });
  });
  client.on(Events.Error, (err) => {
    log.error("Discord istemci hatası", { err });
  });
  client.on(Events.Warn, (message) => {
    log.warn("Discord istemci uyarısı", { message });
  });

  return client;
}
