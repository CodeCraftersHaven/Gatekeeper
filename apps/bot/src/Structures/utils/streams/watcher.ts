import { EmbedBuilder, type Client, type TextBasedChannel } from "discord.js";
import { StreamPlatform, type PrismaClient } from "@prisma/client";
import { getProvider } from "./index.js";

const POLL_INTERVAL_MS = 60 * 1000;

export function startStreamWatcher(client: Client, prisma: PrismaClient) {
    let isChecking = false;

    const checkAllPlatforms = async () => {
        if (isChecking) return;
        isChecking = true;

        try {
            const accounts = await prisma.streamAccount.findMany({
                where: { guild: { liveAlertChannelId: { not: null } } },
                include: { guild: { select: { liveAlertChannelId: true } } },
            });

            if (accounts.length === 0) return;

            const byPlatform = new Map<StreamPlatform, typeof accounts>();
            for (const acc of accounts) {
                const list = byPlatform.get(acc.platform) ?? [];
                list.push(acc);
                byPlatform.set(acc.platform, list);
            }

            for (const [platform, group] of byPlatform) {
                const provider = getProvider(platform);
                if (!provider) continue;

                const handles = [...new Set(group.map((g) => g.handle))];
                const liveMap = await provider.checkLive(handles);

                for (const entry of group) {
                    const stream = liveMap.get(entry.handle.toLowerCase());
                    const channelId = entry.guild.liveAlertChannelId;
                    if (!channelId) continue;

                    if (!stream) {
                        if (entry.isLive) {
                            await prisma.streamAccount.update({
                                where: { id: entry.id },
                                data: { isLive: false },
                            });
                        }
                        continue;
                    }

                    if (entry.isLive && entry.lastStreamId === stream.streamId) continue;

                    await prisma.streamAccount.update({
                        where: { id: entry.id },
                        data: { isLive: true, lastStreamId: stream.streamId },
                    });

                    const embed = new EmbedBuilder()
                        .setColor(provider.color)
                        .setAuthor({ name: `${stream.displayName} is LIVE on ${provider.label}!`, url: stream.url })
                        .setTitle(stream.title)
                        .setURL(stream.url);

                    if (stream.category) {
                        embed.addFields({ name: "Category", value: stream.category, inline: true });
                    }
                    if (typeof stream.viewerCount === "number") {
                        embed.addFields({ name: "Viewers", value: stream.viewerCount.toLocaleString(), inline: true });
                    }
                    if (stream.thumbnailUrl) embed.setImage(stream.thumbnailUrl);
                    if (stream.startedAt) embed.setTimestamp(stream.startedAt);

                    const content = `<@${entry.userId}> is now live on **${provider.label}**! ${stream.url}`;

                    if (client.shard) {
                        await client.shard.broadcastEval(
                            async (c, payload) => {
                                const ch = c.channels.cache.get(payload.channelId);
                                if (!ch || !ch.isTextBased() || !("send" in ch)) return;

                                await ch.send({
                                    content: payload.content,
                                    embeds: [payload.embed],
                                    allowedMentions: {
                                        parse: [],
                                        repliedUser: false,
                                    },                                    
                                });
                            },
                            { context: { channelId, content, embed: embed.toJSON() } }
                        );
                    } else {
                        const ch = client.channels.cache.get(channelId) as TextBasedChannel | undefined;
                        if (ch && "send" in ch) {
                            await ch.send({
                                content,
                                embeds: [embed],
                                allowedMentions: {
                                    parse: [],
                                    repliedUser: false,
                                },
                            });
                        }
                    }
                }
            }
        } catch (err) {
            console.error("[StreamWatcher] Error polling live streams:", err);
        } finally {
            isChecking = false;
        }
    };

    void checkAllPlatforms();
    setInterval(() => void checkAllPlatforms(), POLL_INTERVAL_MS);
}
