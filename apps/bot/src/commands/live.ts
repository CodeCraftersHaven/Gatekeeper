import { commandModule, CommandType } from "@sern/handler";
import { StreamPlatform } from "@prisma/client";
import {
    ApplicationCommandOptionType,
    MessageFlags,
    PermissionFlagsBits,
} from "discord.js";
import { getProvider, IntegrationContextType } from "#utils";
import { publishConfig } from "#plugins";

const PLATFORM_CHOICES = [
  { name: "Twitch", value: StreamPlatform.TWITCH },
  { name: "Kick", value: StreamPlatform.KICK },
  { name: "YouTube", value: StreamPlatform.YOUTUBE },
];

export default commandModule({
    type: CommandType.Slash,
    description: "Configure server live alerts and manage multi-platform creator links.",
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.UseApplicationCommands,
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
        })
    ],
    options: [
        {
            name: "add",
            description: "Add a live platform channel to your profile (supports multiple).",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "platform",
                    description: "Streaming platform",
                    type: ApplicationCommandOptionType.String,
                    choices: PLATFORM_CHOICES,
                    required: true,
                },
                {
                    name: "handle",
                    description: "Username, @handle, or full channel URL",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                },
                {
                    name: "user",
                    description: "Discord user (defaults to you)",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "edit",
            description: "Edit an existing linked channel handle.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "platform",
                    description: "Platform to edit",
                    type: ApplicationCommandOptionType.String,
                    choices: PLATFORM_CHOICES,
                    required: true,
                },
                {
                    name: "old_handle",
                    description: "Current username/handle you want to change",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                },
                {
                    name: "new_handle",
                    description: "New username/handle or URL",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                },
                {
                    name: "user",
                    description: "Discord user (defaults to you)",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "remove",
            description: "Remove a linked live channel.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "platform",
                    description: "Platform to remove from",
                    type: ApplicationCommandOptionType.String,
                    choices: PLATFORM_CHOICES,
                    required: true,
                },
                {
                    name: "handle",
                    description: "Username/handle or URL to remove",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                },
                {
                    name: "user",
                    description: "Discord user (defaults to you)",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "list",
            description: "View linked live channels for a user or the whole server.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "user",
                    description: "Filter by a specific Discord user",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "status",
            description: "Show the live status of all tracked creator channels.",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async execute(ctx, { deps }) {
        const { prisma } = deps;
        if (!ctx.guildId) {
            return ctx.reply({
                content: "This command can only be used inside a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const sub = ctx.options.getSubcommand();

        if (sub === "status") {
            await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
            try {
                const { message, edited } = await deps.sticky.showLiveStatus(ctx.guildId, ctx.interaction.channelId);
                return ctx.interaction.editReply(`${edited ? "Updated" : "Posted"} the live status: ${message.url}`);
            } catch (error) {
                console.error("[LiveStatus] Failed to show status:", error);
                return ctx.interaction.editReply("Could not post the live status. Check that I can view and send messages in this channel.");
            }
        }

        const targetUser = ctx.options.getUser("user") ?? ctx.user;

        if (sub === "add") {
            const platform = ctx.options.getString("platform", true) as StreamPlatform;
            const provider = getProvider(platform);
            const handle = provider
                ? provider.normalizeHandle(ctx.options.getString("handle", true))
                : ctx.options.getString("handle", true).trim().toLowerCase();

            await prisma.streamAccount.upsert({
                where: {
                    gID_userId_platform_handle: {
                        gID: ctx.guildId,
                        userId: targetUser.id,
                        platform,
                        handle,
                    },
                },
                update: {},
                create: {
                    gID: ctx.guildId,
                    userId: targetUser.id,
                    platform,
                    handle,
                },
            });

            return ctx.reply({
                content: `Added **${provider?.label ?? platform}** channel \`${handle}\` for <@${targetUser.id}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (sub === "edit") {
            const platform = ctx.options.getString("platform", true) as StreamPlatform;
            const provider = getProvider(platform);
            const normalize = (v: string) => (provider ? provider.normalizeHandle(v) : v.trim().toLowerCase());

            const oldHandle = normalize(ctx.options.getString("old_handle", true));
            const newHandle = normalize(ctx.options.getString("new_handle", true));

            const updated = await prisma.streamAccount.updateMany({
                where: { gID: ctx.guildId, userId: targetUser.id, platform, handle: oldHandle },
                data: { handle: newHandle, isLive: false, lastStreamId: null },
            });

            if (updated.count === 0) {
                return ctx.reply({
                    content: `Could not find **${provider?.label ?? platform}** channel \`${oldHandle}\` for <@${targetUser.id}>.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return ctx.reply({
                content: `Updated **${provider?.label ?? platform}** channel for <@${targetUser.id}>: \`${oldHandle}\` → \`${newHandle}\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (sub === "remove") {
            const platform = ctx.options.getString("platform", true) as StreamPlatform;
            const provider = getProvider(platform);
            const handle = provider
                ? provider.normalizeHandle(ctx.options.getString("handle", true))
                : ctx.options.getString("handle", true).trim().toLowerCase();

            const deleted = await prisma.streamAccount.deleteMany({
                where: { gID: ctx.guildId, userId: targetUser.id, platform, handle },
            });

            if (deleted.count === 0) {
                return ctx.reply({
                    content: `**${provider?.label ?? platform}** channel \`${handle}\` was not found for <@${targetUser.id}>.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return ctx.reply({
                content: `Removed **${provider?.label ?? platform}** channel \`${handle}\` from <@${targetUser.id}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const filterUser = ctx.options.getUser("user");
        const guild = await prisma.guild.findUnique({
            where: { gID: ctx.guildId },
            select: { liveAlertChannelId: true },
        });

        const entries = await prisma.streamAccount.findMany({
            where: {
                gID: ctx.guildId,
                ...(filterUser ? { userId: filterUser.id } : {}),
            },
            orderBy: [{ userId: "asc" }, { platform: "asc" }],
        });

        const channelLine = guild?.liveAlertChannelId
            ? `Alert Channel: <#${guild.liveAlertChannelId}>`
            : "Alert Channel: *Not set yet (configure it in `/setup` → Community channels)*";

        if (entries.length === 0) {
            return ctx.reply({
                content: `${channelLine}\nNo live channels linked yet.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const lines = entries.map(
            (e) =>
                `• <@${e.userId}> — **${e.platform}**: \`${e.handle}\` ${e.isLive ? "🔴 Live" : "⚫ Offline"}`
        );

        return ctx.reply({
            content: `${channelLine}\n\n**Linked Lives (${entries.length})**\n${lines.join("\n")}`,
            flags: MessageFlags.Ephemeral,
        });
    },
});
