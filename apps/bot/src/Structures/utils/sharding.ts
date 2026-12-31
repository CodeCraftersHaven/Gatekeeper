import type { Client } from "discord.js";

export async function getTotalGuildCount(client: Client): Promise<number> {
    if (!client.shard) return client.guilds.cache.size;

    const counts = (await client.shard.fetchClientValues("guilds.cache.size")) as number[];
    return counts.reduce((sum, count) => sum + count, 0);
}

export async function findGuildAcrossShards(client: Client, guildId: string) {
    if (!client.shard) {
        const g = client.guilds.cache.get(guildId);
        return g ? { id: g.id, name: g.name, memberCount: g.memberCount, shardId: 0 } : null;
    }

    const results = await client.shard.broadcastEval(
        (c, { targetId }) => {
            const g = c.guilds.cache.get(targetId);
            if (!g) return null;
            return {
                id: g.id,
                name: g.name,
                memberCount: g.memberCount,
                shardId: c.shard?.ids[0] ?? 0,
            };
        },
        { context: { targetId: guildId } }
    );

    return results.find((res) => res !== null) ?? null;
}
