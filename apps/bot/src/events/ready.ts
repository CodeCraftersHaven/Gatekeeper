import { eventModule, EventType, Service } from "@sern/handler";
import { Events } from "discord.js";
import { channelUpdater } from "#utils";

export default eventModule({
  name: Events.ClientReady,
  type: EventType.Discord,
  execute: async (client) => {
    const prisma = Service('prisma');

    const syncMemberCounts = async () => {
      for (const guild of client.guilds.cache.values()) {
        try {
          await guild.members.fetch();
          const settings = await prisma.guild.findUnique({ where: { gID: guild.id }, select: { nonVerifiedRoleId: true } });
          const unverifiedRoleId = settings?.nonVerifiedRoleId ?? "";
          const unverifiedCount = guild.members.cache.filter((member) => !member.user.bot && Boolean(unverifiedRoleId) && member.roles.cache.has(unverifiedRoleId) && member.roles.cache.filter((role) => role.id !== guild.id).size === 1).size;
          const userCount = Math.max(0, guild.members.cache.filter((member) => !member.user.bot).size - unverifiedCount);
          const botCount = guild.members.cache.filter((member) => member.user.bot).size;
          const allCount = Math.max(0, guild.memberCount - unverifiedCount);

          await prisma.guild.upsert({
            where: { gID: guild.id },
            update: { gName: guild.name },
            create: { gID: guild.id, gName: guild.name },
          });
          await prisma.serverStats.upsert({
            where: { gID: guild.id },
            update: { userCount, botCount, allCount, unverifiedCount },
            create: { gID: guild.id, userCount, botCount, allCount, unverifiedCount },
          });
          const stats = await prisma.serverStats.findUnique({ where: { gID: guild.id } });
          if (stats && stats.allCountChan && stats.userCountChan && stats.botCountChan) await channelUpdater(guild);
        } catch (error) {
          console.error(`Failed to sync member count for ${guild.name} (${guild.id})`, error);
        }
      }
    };

    await syncMemberCounts();
    setInterval(() => void syncMemberCounts(), 5 * 60 * 1000);

    const divider = "═".repeat(48);
    const serverCount = client.guilds.cache.size;
    const userCount = client.guilds.cache.reduce((acc, guild) => acc + guild.memberCount, 0);
    const channelCount = client.channels.cache.size;
    const shardId = client.shard ? client.shard.ids[0] : 0;
    const totalShards = client.shard?.count ?? 1;

    console.log(`
╔${divider}╗
    GATEKEEPER  •  SYSTEM ONLINE
  • Bot Tag       : ${client.user.tag}
  • Serving       : ${serverCount} guild(s) | ${userCount.toLocaleString()} members
  • Shards        : ${totalShards} shard(s)
  • Channels      : ${channelCount} tracked
  • Latency       : ${client.ws.ping}ms
  • Node Version  : ${process.version}
╚${divider}╝
        `.trim());


    if (shardId === 0) {
      console.log(`[Shard #${shardId}] Primary shard initialized background workers.`);
    }
  }
});