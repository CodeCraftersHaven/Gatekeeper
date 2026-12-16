import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    type Client,
    ContainerBuilder,
    type InteractionEditReplyOptions,
    MessageFlags,
    SeparatorSpacingSize,
    Status,
    TextDisplayBuilder,
} from "discord.js";

const SHARDS_PER_PAGE = 10;

interface ShardSnapshot {
    id: number;
    status: Status;
    guilds: number;
    users: number;
    ping: number;
    memoryMB: number;
    uptimeSec: number;
}

function formatUptime(totalSeconds: number): string {
    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor((totalSeconds % 86_400) / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (parts.length === 0 || seconds > 0) parts.push(`${seconds}s`);

    return parts.slice(0, 3).join(" ");
}

function formatStatus(status: Status): string {
    switch (status) {
        case Status.Ready:
            return "🟢 Online";
        case Status.Connecting:
        case Status.Reconnecting:
        case Status.Identifying:
        case Status.Resuming:
            return "🟡 Connecting";
        case Status.Idle:
        case Status.WaitingForGuilds:
            return "🟠 Warming Up";
        default:
            return "🔴 Offline";
    }
}

export async function buildShardsPayload(
    client: Client,
    ownerId: string,
    requestedPage = 0
): Promise<Pick<InteractionEditReplyOptions, "flags" | "components">> {
    const currentShardId = client.shard?.ids[0] ?? 0;

    let shards: ShardSnapshot[];
    if (client.shard) {
        shards = await client.shard.broadcastEval((c) => ({
            id: c.shard?.ids[0] ?? 0,
            status: c.ws.status,
            guilds: c.guilds.cache.size,
            users: c.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0),
            ping: Math.round(c.ws.ping),
            memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
            uptimeSec: Math.floor((c.uptime ?? 0) / 1000),
        }));
    } else {
        shards = [
            {
                id: 0,
                status: client.ws.status,
                guilds: client.guilds.cache.size,
                users: client.guilds.cache.reduce((acc, g) => acc + g.memberCount, 0),
                ping: Math.round(client.ws.ping),
                memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
                uptimeSec: Math.floor((client.uptime ?? 0) / 1000),
            },
        ];
    }

    shards.sort((a, b) => a.id - b.id);

    const totalGuilds = shards.reduce((sum, s) => sum + s.guilds, 0);
    const totalUsers = shards.reduce((sum, s) => sum + s.users, 0);
    const totalMemoryMB = shards.reduce((sum, s) => sum + s.memoryMB, 0);
    const avgPing = Math.round(
        shards.reduce((sum, s) => sum + Math.max(0, s.ping), 0) / shards.length
    );

    const allReady = shards.every((s) => s.status === Status.Ready);
    const accentColor = allReady ? 0x57f287 : 0xfee75c;

    const totalPages = Math.max(1, Math.ceil(shards.length / SHARDS_PER_PAGE));
    const page = Math.min(Math.max(0, requestedPage), totalPages - 1);
    const pageShards = shards.slice(page * SHARDS_PER_PAGE, (page + 1) * SHARDS_PER_PAGE);

    const shardLines = pageShards.map((s) => {
        const marker = s.id === currentShardId ? " *(This Server)*" : "";
        const pingText = s.ping >= 0 ? `${s.ping}ms` : "N/A";

        return [
            `**Shard #${s.id + 1}** • ${formatStatus(s.status)}${marker}`,
            `-# Ping: \`${pingText}\` • Servers: \`${s.guilds.toLocaleString()}\` • Users: \`${s.users.toLocaleString()}\` • RAM: \`${s.memoryMB} MB\` • Uptime: \`${formatUptime(s.uptimeSec)}\``,
        ].join("\n");
    });

    const container = new ContainerBuilder()
        .setAccentColor(accentColor)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## 🛡️ Cluster & Shard Status",
                    `**Shards:** \`${shards.length}\` • **Total Servers:** \`${totalGuilds.toLocaleString()}\` • **Total Users:** \`${totalUsers.toLocaleString()}\``,
                    `**Avg Ping:** \`${avgPing}ms\` • **Total RAM:** \`${totalMemoryMB.toLocaleString()} MB\``,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) =>
            sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(shardLines.join("\n\n"))
        );

    const controls = new ActionRowBuilder<ButtonBuilder>();

    if (totalPages > 1) {
        controls.addComponents(
            new ButtonBuilder()
                .setCustomId(`sp/${ownerId}/${page - 1}`)
                .setLabel("Previous")
                .setEmoji("◀️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(page === 0),
            new ButtonBuilder()
                .setCustomId(`sp/${ownerId}/indicator`)
                .setLabel(`Page ${page + 1} / ${totalPages}`)
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(true),
            new ButtonBuilder()
                .setCustomId(`sp/${ownerId}/${page + 1}`)
                .setLabel("Next")
                .setEmoji("▶️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(page >= totalPages - 1)
        );
    }

    controls.addComponents(
        new ButtonBuilder()
            .setCustomId(`sp/${ownerId}/${page}`)
            .setLabel("Refresh")
            .setEmoji("🔄")
            .setStyle(ButtonStyle.Primary)
    );

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [container, controls],
    };
}
