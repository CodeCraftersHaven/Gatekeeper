import { eventModule, EventType, Service } from "@sern/handler";
import { ActivityType, Events, PresenceUpdateStatus } from "discord.js";
import { channelUpdater, startStreamWatcher, startTallySubmissionWorker, startTallyUpdateWatcher, startYoutubeUploadWatcher } from "#utils";
import type { Gatekeeper } from "#Gatekeeper";

export default eventModule({
  name: Events.ClientReady,
  type: EventType.Discord,
  execute: async (rawClient) => {
    const client = rawClient as Gatekeeper;
    const prisma = Service("prisma");

    const shardId = client.shard ? client.shard.ids[0] : 0;
    const totalShards = client.shard?.count ?? 1;

    client.updatePresence = async () => {
      if (!client.clusterReady) return;
      try {
        const totalServers = client.shard
          ? ((await client.shard.fetchClientValues("guilds.cache.size")) as number[]).reduce(
            (acc, count) => acc + count,
            0
          )
          : client.guilds.cache.size;

        client.user?.setPresence({
          status: PresenceUpdateStatus.Online,
          activities: [
            {
              name: "Custom Status",
              type: ActivityType.Custom,
              state: `🛡️ Guarding ${totalServers.toLocaleString()} ${totalServers === 1 ? "server" : "servers"} on Shard ${shardId + 1}/${totalShards}`,
            },
          ],
        });
      } catch (err) {
        console.error(`[Shard #${shardId}] Failed to update presence:`, err);
      }
    };

    if (!client.shard || client.clusterReady) {
      client.clusterReady = true;
      await client.updatePresence();
    }

    setInterval(() => void client.updatePresence?.(), 60 * 1000);
    startTallySubmissionWorker(client, prisma);

    let isSyncing = false;
    const syncMemberCounts = async () => {
      if (isSyncing) return;
      isSyncing = true;

      try {
        for (const guild of client.guilds.cache.values()) {
          try {
            await guild.members.fetch();
            const settings = await prisma.guild.findUnique({
              where: { gID: guild.id },
              select: { nonVerifiedRoleId: true },
            });
            const unverifiedRoleId = settings?.nonVerifiedRoleId ?? "";
            const unverifiedCount = guild.members.cache.filter(
              (member) =>
                !member.user.bot &&
                Boolean(unverifiedRoleId) &&
                member.roles.cache.has(unverifiedRoleId) &&
                member.roles.cache.filter((role) => role.id !== guild.id).size === 1
            ).size;
            const userCount = Math.max(
              0,
              guild.members.cache.filter((member) => !member.user.bot).size - unverifiedCount
            );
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
            if (stats && stats.allCountChan && stats.userCountChan && stats.botCountChan) {
              await channelUpdater(guild);
            }
          } catch (error) {
            console.error(
              `[Shard #${shardId}] Failed to sync member count for ${guild.name} (${guild.id})`,
              error
            );
          }
        }
      } finally {
        isSyncing = false;
      }
    };

    await syncMemberCounts();
    setInterval(() => void syncMemberCounts(), 5 * 60 * 1000);

    const divider = "═".repeat(52);
    const localServers = client.guilds.cache.size;
    const localUsers = client.guilds.cache.reduce((acc, guild) => acc + guild.memberCount, 0);
    const channelCount = client.channels.cache.size;

    let clusterServers = localServers;
    let clusterUsers = localUsers;

    if (client.shard) {
      const totals = await client.shard
        .broadcastEval((c) => ({
          guilds: c.guilds.cache.size,
          users: c.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0),
        }))
        .catch(() => null);

      if (totals) {
        clusterServers = totals.reduce((acc, t) => acc + t.guilds, 0);
        clusterUsers = totals.reduce((acc, t) => acc + t.users, 0);
      }
    }

    console.log(
      `
╔${divider}╗
    GATEKEEPER  •  SHARD #${shardId + 1}/${totalShards} ONLINE
  • Bot Tag       : ${client.user?.tag}
  • Shard Scope   : ${localServers} guild(s) | ${localUsers.toLocaleString()} members
  • Cluster Total : ${clusterServers} guild(s) | ${clusterUsers.toLocaleString()} members
  • Channels      : ${channelCount} tracked
  • Latency       : ${client.ws.ping}ms
  • Node Version  : ${process.version}
╚${divider}╝
      `.trim()
    );

    if (shardId === 0) {
      startStreamWatcher(client, prisma);
      startYoutubeUploadWatcher(client, prisma);
      startTallyUpdateWatcher(client, prisma);
      console.log(`[Shard #${shardId}] Primary shard initialized background workers.`);
    }
  },
});
