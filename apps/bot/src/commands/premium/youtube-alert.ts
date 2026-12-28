import { commandModule, CommandType } from "@sern/handler";
import { Prisma } from "@gatekeeper/database";
import { ApplicationCommandOptionType, ChannelType, MessageFlags, PermissionFlagsBits } from "discord.js";
import {
    DEFAULT_YOUTUBE_UPLOAD_MESSAGE,
    formatYoutubeUploadMessage,
    getYoutubeUploads,
    hasPremiumAccess,
    isValidYoutubeUploadMessageTemplate,
    youtubeUploadSetupMessageModal,
} from "#utils";

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

function normalizeChannelId(value: string) {
    const input = value.trim();
    if (CHANNEL_ID_PATTERN.test(input)) return input;

    try {
        const url = new URL(input);
        if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
        const match = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})\/?$/);
        return match?.[1] ?? null;
    } catch {
        return null;
    }
}

export default commandModule({
    type: CommandType.Slash,
    description: "Manage premium YouTube upload alerts for your account.",
    options: [
        {
            name: "setup",
            description: "Post new uploads from your YouTube channel in this server.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "youtube_channel",
                    description: "YouTube channel ID (UC...) or /channel/UC... URL",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                },
                {
                    name: "destination",
                    description: "Server channel for upload announcements",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
                    required: true,
                },
            ],
        },
        {
            name: "status",
            description: "Show your upload alert setup in this server.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "message",
            description: "Edit the notification message for new uploads.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "template",
                    description: "Message using {video_title} and {video_link}.",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    min_length: 1,
                    max_length: 2000,
                },
            ],
        },
        {
            name: "remove",
            description: "Remove your YouTube upload alert setup.",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        if (!ctx.guild) {
            return ctx.reply({
                content: "This command can only be used inside a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = ctx.options.getSubcommand();
        const existing = await prisma.youtubeUploadSubscription.findUnique({
            where: { userId: ctx.user.id },
        });

        if (subcommand === "status") {
            if (!existing || existing.guildId !== ctx.guild.id) {
                return ctx.reply({
                    content: "You do not have a YouTube upload alert set up in this server.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            return ctx.reply({
                content: `Your YouTube channel \`${existing.youtubeChannelId}\` posts new uploads in <#${existing.channelId}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "remove") {
            if (!existing || existing.guildId !== ctx.guild.id) {
                return ctx.reply({
                    content: "You do not have a YouTube upload alert set up in this server.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            await prisma.youtubeUploadSubscription.delete({ where: { id: existing.id } });
            return ctx.reply({
                content: "Your YouTube upload alert setup has been removed.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!(await hasPremiumAccess(prisma, ctx.user.id, ctx.guild.id))) {
            return ctx.reply({
                content: "YouTube upload alerts are a premium feature. Use `/premium subscribe` to get premium.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "message") {
            if (!existing || existing.guildId !== ctx.guild.id) {
                return ctx.reply({
                    content: "Set up a YouTube upload alert in this server before editing its message.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const template = ctx.options.getString("template", true);
            if (!isValidYoutubeUploadMessageTemplate(template)) {
                return ctx.reply({
                    content: "That message template would exceed Discord's 2,000-character limit after the title and link are inserted.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            await prisma.youtubeUploadSubscription.update({
                where: { id: existing.id },
                data: { messageTemplate: template },
            });
            const preview = formatYoutubeUploadMessage(template, {
                id: "preview",
                title: "A new video from the channel",
                url: "https://www.youtube.com/watch?v=abcdefghijk",
            });
            return ctx.reply({
                embeds: [{ title: "YouTube notification message saved", description: preview }],
                allowedMentions: { parse: [] },
                flags: MessageFlags.Ephemeral,
            });
        }

        if (existing && existing.guildId !== ctx.guild.id) {
            return ctx.reply({
                content: `You already use YouTube upload alerts in <#${existing.guildId}>. Remove that setup first; each user can configure alerts in only one server.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const youtubeChannelId = normalizeChannelId(ctx.options.getString("youtube_channel", true));
        if (!youtubeChannelId) {
            return ctx.reply({
                content: "Provide a YouTube channel ID beginning with `UC`, or a `youtube.com/channel/UC...` URL.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const destination = ctx.options.getChannel("destination", true);
        if ((destination.type !== ChannelType.GuildText && destination.type !== ChannelType.GuildAnnouncement) || !('send' in destination)) {
            return ctx.reply({
                content: "Choose a text or announcement channel.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const botMember = await ctx.guild.members.fetchMe();
        const requiredPermissions = [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.SendMessages,
        ];
        if (!destination.permissionsFor(botMember)?.has(requiredPermissions)) {
            return ctx.reply({
                content: "I need permission to view the channel, read its message history, and send messages there.",
                flags: MessageFlags.Ephemeral,
            });
        }

        let uploads;
        try {
            uploads = await getYoutubeUploads(youtubeChannelId);
        } catch (error) {
            console.error(`[YouTubeUploads] Could not verify channel ${youtubeChannelId}:`, error);
            return ctx.reply({
                content: "I could not verify that channel with the YouTube Data API. Check the channel ID, API key, and quota.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await prisma.guild.upsert({
            where: { gID: ctx.guild.id },
            update: { gName: ctx.guild.name },
            create: { gID: ctx.guild.id, gName: ctx.guild.name },
        });

        const latestVideoId = uploads[0]?.id ?? null;
        if (existing) {
            await prisma.youtubeUploadSubscription.update({
                where: { id: existing.id },
                data: {
                    channelId: destination.id,
                    youtubeChannelId,
                    lastVideoId: latestVideoId,
                    messageTemplate: DEFAULT_YOUTUBE_UPLOAD_MESSAGE,
                },
            });
        } else {
            try {
                await prisma.youtubeUploadSubscription.create({
                    data: {
                        userId: ctx.user.id,
                        guildId: ctx.guild.id,
                        channelId: destination.id,
                        youtubeChannelId,
                        messageTemplate: DEFAULT_YOUTUBE_UPLOAD_MESSAGE,
                        lastVideoId: latestVideoId,
                    },
                });
            } catch (error) {
                if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
                    return ctx.reply({
                        content: "You already have an upload alert set up in another server. Remove it there first.",
                        flags: MessageFlags.Ephemeral,
                    });
                }
                throw error;
            }
        }

        return ctx.interaction.showModal(youtubeUploadSetupMessageModal());
    },
});
