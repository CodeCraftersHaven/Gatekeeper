import type { PrismaClient } from "@prisma/client";
import { env } from "@gatekeeper/config";
import {
    BaseGuildTextChannel,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    type Client,
    type Message,
    type ModalSubmitInteraction,
} from "discord.js";
import { hasPremiumAccess, isOwner } from "./premium.js";

const POLL_INTERVAL_MS = 5 * 60 * 1000;
const YOUTUBE_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const uploadsPlaylistCache = new Map<string, string>();
const uploadsPlaylistRequests = new Map<string, Promise<string>>();
export const YOUTUBE_SETUP_MESSAGE_MODAL_ID = "youtube-alert-setup-message";
const YOUTUBE_SETUP_MESSAGE_INPUT_ID = "youtube-alert-message-template";
export const DEFAULT_YOUTUBE_UPLOAD_MESSAGE = "🎬 **{video_title}**\n🔗 {video_link}";
const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

type YoutubeApiError = {
    error?: {
        message?: string;
        errors?: Array<{ reason?: string }>;
    };
};

type YoutubeChannelListResponse = {
    items?: Array<{
        id?: string;
        contentDetails?: {
            relatedPlaylists?: { uploads?: string };
        };
    }>;
};

type YoutubePlaylistItemsResponse = {
    items?: Array<{
        contentDetails?: { videoId?: string };
        snippet?: {
            title?: string;
            resourceId?: { videoId?: string };
        };
    }>;
};

export type YoutubeVideo = {
    id: string;
    title: string;
    url: string;
};

export function formatYoutubeUploadMessage(template: string, video: YoutubeVideo) {
    return template
        .replaceAll("{video_title}", video.title)
        .replaceAll("{video_link}", video.url);
}

export function isValidYoutubeUploadMessageTemplate(template: string) {
    if (!template.trim() || template.length > 2000) return false;
    return formatYoutubeUploadMessage(template, {
        id: "preview",
        title: "\u{1F600}".repeat(100),
        url: "https://www.youtube.com/watch?v=XXXXXXXXXXX",
    }).length <= 2000;
}

async function youtubeDataRequest<T>(url: URL): Promise<T> {
    if (!env.YOUTUBE_API_KEY) {
        throw new Error("YouTube Data API is not configured. Set YOUTUBE_API_KEY.");
    }

    url.searchParams.set("key", env.YOUTUBE_API_KEY);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
        const body = await response.json() as YoutubeApiError;
        const reason = body.error?.errors?.map((error) => error.reason).filter(Boolean).join(", ");
        throw new Error(
            `YouTube Data API returned HTTP ${response.status}${reason ? ` (${reason})` : ""}: ${body.error?.message ?? "request failed"}`,
        );
    }
    return response.json() as Promise<T>;
}

async function getUploadsPlaylistId(channelId: string): Promise<string> {
    const cached = uploadsPlaylistCache.get(channelId);
    if (cached) return cached;

    const pending = uploadsPlaylistRequests.get(channelId);
    if (pending) return pending;

    const url = new URL("https://youtube.googleapis.com/youtube/v3/channels");
    url.searchParams.set("part", "contentDetails");
    url.searchParams.set("id", channelId);
    const request = youtubeDataRequest<YoutubeChannelListResponse>(url)
        .then((response) => {
            const playlistId = response.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
            if (!response.items?.[0]?.id || !playlistId) {
                throw new Error(`YouTube channel ${channelId} was not found or has no uploads playlist.`);
            }
            uploadsPlaylistCache.set(channelId, playlistId);
            return playlistId;
        });
    uploadsPlaylistRequests.set(channelId, request);
    try {
        return await request;
    } finally {
        if (uploadsPlaylistRequests.get(channelId) === request) {
            uploadsPlaylistRequests.delete(channelId);
        }
    }
}

function getChannelLookup(input: string) {
    const value = input.trim();
    if (YOUTUBE_CHANNEL_ID_PATTERN.test(value)) return { parameter: "id", value };
    if (value.startsWith("@") && value.length > 1) {
        return { parameter: "forHandle", value: value.slice(1) };
    }

    try {
        const urlInput = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`;
        const url = new URL(urlInput);
        if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
        const channelMatch = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/.*)?$/);
        if (channelMatch?.[1]) return { parameter: "id", value: channelMatch[1] };
        const handleMatch = url.pathname.match(/^\/@([^/]+)(?:\/.*)?$/);
        if (handleMatch?.[1]) return { parameter: "forHandle", value: decodeURIComponent(handleMatch[1]).replace(/^@/, "") };
        const usernameMatch = url.pathname.match(/^\/user\/([^/]+)(?:\/.*)?$/);
        if (usernameMatch?.[1]) return { parameter: "forUsername", value: decodeURIComponent(usernameMatch[1]) };
        return null;
    } catch {
        return null;
    }
}

export async function resolveYoutubeChannelId(input: string): Promise<string> {
    const lookup = getChannelLookup(input);
    if (!lookup) {
        throw new Error("Enter a channel ID, a youtube.com/channel/... or youtube.com/@handle URL, or an @handle.");
    }
    if (lookup.parameter === "id") {
        await getUploadsPlaylistId(lookup.value);
        return lookup.value;
    }

    const url = new URL("https://youtube.googleapis.com/youtube/v3/channels");
    url.searchParams.set("part", "contentDetails");
    url.searchParams.set(lookup.parameter, lookup.value);
    const response = await youtubeDataRequest<YoutubeChannelListResponse>(url);
    const channel = response.items?.[0];
    const channelId = channel?.id;
    const playlistId = channel?.contentDetails?.relatedPlaylists?.uploads;
    if (!channelId || !playlistId) {
        throw new Error(`YouTube channel was not found for ${input}.`);
    }
    uploadsPlaylistCache.set(channelId, playlistId);
    return channelId;
}

export function youtubeUploadSetupMessageModal() {
    return new ModalBuilder()
        .setCustomId(YOUTUBE_SETUP_MESSAGE_MODAL_ID)
        .setTitle("Customize upload message")
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Notification message (optional)")
                .setDescription("Use {video_title} and {video_link}; leave blank for the default.")
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId(YOUTUBE_SETUP_MESSAGE_INPUT_ID)
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(false)
                        .setMaxLength(2000)
                        .setPlaceholder("Leave blank for the default message"),
                ),
        );
}

export async function handleYoutubeUploadSetupMessage(
    interaction: ModalSubmitInteraction,
    prisma: PrismaClient,
) {
    if (interaction.customId !== YOUTUBE_SETUP_MESSAGE_MODAL_ID) return false;
    if (!interaction.inGuild() || !interaction.guildId) {
        await interaction.reply({
            content: "This setup can only be completed in a server.",
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }

    if (!(await hasPremiumAccess(prisma, interaction.user.id, interaction.guildId))) {
        await interaction.reply({
            content: "YouTube upload alerts are a premium feature. Use `/premium subscribe` to get premium.",
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }

    const subscription = await prisma.youtubeUploadSubscription.findUnique({
        where: { userId: interaction.user.id },
    });
    if (!subscription || subscription.guildId !== interaction.guildId) {
        await interaction.reply({
            content: "Your YouTube upload alert setup could not be found in this server. Run `/youtube-alert setup` again.",
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }

    const enteredTemplate = interaction.fields.getTextInputValue(YOUTUBE_SETUP_MESSAGE_INPUT_ID).trim();
    if (enteredTemplate && !isValidYoutubeUploadMessageTemplate(enteredTemplate)) {
        await interaction.reply({
            content: "That message template would exceed Discord's 2,000-character limit after the title and link are inserted.",
            flags: MessageFlags.Ephemeral,
        });
        return true;
    }

    const savedSubscription = enteredTemplate
        ? await prisma.youtubeUploadSubscription.update({
            where: { id: subscription.id },
            data: { messageTemplate: enteredTemplate },
        })
        : subscription;
    const preview = formatYoutubeUploadMessage(savedSubscription.messageTemplate, {
        id: "preview",
        title: "A new video from the channel",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
    });
    await interaction.reply({
        embeds: [{ title: "YouTube upload alert is ready", description: preview }],
        allowedMentions: { parse: [] },
        flags: MessageFlags.Ephemeral,
    });
    return true;
}

function getYoutubeVideoId(rawUrl: string) {
    const cleanUrl = rawUrl.replace(/[.,!?;:)\]}]+$/u, "");
    try {
        const url = new URL(cleanUrl);
        const host = url.hostname.toLowerCase();
        if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] ?? null;
        if (
            host !== "youtube.com" &&
            !host.endsWith(".youtube.com") &&
            host !== "youtube-nocookie.com" &&
            !host.endsWith(".youtube-nocookie.com")
        ) return null;

        if (url.pathname === "/watch") return url.searchParams.get("v");
        return url.pathname.match(/^\/(?:embed|live|shorts|v)\/([^/?#]+)/)?.[1] ?? null;
    } catch {
        return null;
    }
}

function getMessageYoutubeVideoIds(message: Message) {
    const text = [
        message.content,
        ...message.embeds.flatMap((embed) => [
            embed.url ?? "",
            embed.title ?? "",
            embed.description ?? "",
            embed.author?.url ?? "",
            ...embed.fields.map((field) => field.value),
        ]),
    ].join("\n");

    return [...text.matchAll(YOUTUBE_URL_PATTERN)]
        .map(([url]) => getYoutubeVideoId(url))
        .filter((id): id is string => id !== null);
}

async function getPostedYoutubeVideoIds(channel: BaseGuildTextChannel) {
    const videoIds = new Set<string>();
    let before: string | undefined;

    while (true) {
        const messages = await channel.messages.fetch({
            limit: 100,
            ...(before ? { before } : {}),
        });
        for (const message of messages.values()) {
            for (const videoId of getMessageYoutubeVideoIds(message)) videoIds.add(videoId);
        }

        const oldestMessage = messages.last();
        if (!oldestMessage || messages.size < 100) return videoIds;
        before = oldestMessage.id;
    }
}

export async function getYoutubeUploads(channelId: string): Promise<YoutubeVideo[]> {
    const playlistId = await getUploadsPlaylistId(channelId);
    const url = new URL("https://youtube.googleapis.com/youtube/v3/playlistItems");
    url.searchParams.set("part", "snippet,contentDetails");
    url.searchParams.set("playlistId", playlistId);
    url.searchParams.set("maxResults", "50");

    const data = await youtubeDataRequest<YoutubePlaylistItemsResponse>(url);
    return (data.items ?? [])
        .map((item) => ({
            id: item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId,
            title: item.snippet?.title,
        }))
        .filter((entry): entry is { id: string; title: string } =>
            typeof entry.id === "string" && typeof entry.title === "string"
        )
        .map((entry) => ({
            id: entry.id,
            title: entry.title,
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(entry.id)}`,
        }));
}

export function startYoutubeUploadWatcher(client: Client, prisma: PrismaClient) {
    let isChecking = false;
    let missingApiKeyLogged = false;

    const checkUploads = async () => {
        if (isChecking) return;
        isChecking = true;

        try {
            const subscriptions = await prisma.youtubeUploadSubscription.findMany();
            if (subscriptions.length === 0) return;
            if (!env.YOUTUBE_API_KEY) {
                if (!missingApiKeyLogged) {
                    console.error("[YouTubeUploads] YouTube Data API is not configured; set YOUTUBE_API_KEY to enable upload alerts.");
                    missingApiKeyLogged = true;
                }
                return;
            }
            missingApiKeyLogged = false;

            const activeEntitlements = await prisma.premiumEntitlement.findMany({
                where: {
                    active: true,
                    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
                },
                select: { userId: true, guildId: true },
            });
            const entitledUsers = new Set(
                activeEntitlements.flatMap(({ userId }) => userId ? [userId] : []),
            );
            const entitledGuilds = new Set(
                activeEntitlements.flatMap(({ guildId }) => guildId ? [guildId] : []),
            );
            const postedVideosByChannel = new Map<
                string,
                { channel: BaseGuildTextChannel; videoIds: Set<string> }
            >();
            const uploadsByYoutubeChannel = new Map<string, Promise<YoutubeVideo[]>>();

            for (const subscription of subscriptions) {
                if (
                    !entitledUsers.has(subscription.userId) &&
                    !entitledGuilds.has(subscription.guildId) &&
                    !isOwner(subscription.userId)
                ) continue;

                try {
                    let uploadsRequest = uploadsByYoutubeChannel.get(subscription.youtubeChannelId);
                    if (!uploadsRequest) {
                        uploadsRequest = getYoutubeUploads(subscription.youtubeChannelId);
                        uploadsByYoutubeChannel.set(subscription.youtubeChannelId, uploadsRequest);
                    }
                    const uploads = await uploadsRequest;
                    if (uploads.length === 0) continue;

                    const latest = uploads[0];
                    if (!latest) continue;
                    const lastIndex = uploads.findIndex((video) => video.id === subscription.lastVideoId);
                    const newUploads = !subscription.lastVideoId || lastIndex === -1
                        ? [latest]
                        : uploads.slice(0, lastIndex).reverse();
                    if (newUploads.length === 0) continue;

                    let postedVideos = postedVideosByChannel.get(subscription.channelId);
                    if (!postedVideos) {
                        const destination = await client.channels.fetch(subscription.channelId);
                        if (!(destination instanceof BaseGuildTextChannel)) {
                            throw new Error(`Configured YouTube alert destination ${subscription.channelId} is not a guild text channel`);
                        }
                        postedVideos = {
                            channel: destination,
                            videoIds: await getPostedYoutubeVideoIds(destination),
                        };
                        postedVideosByChannel.set(subscription.channelId, postedVideos);
                    }

                    for (const video of newUploads) {
                        if (postedVideos.videoIds.has(video.id)) {
                            await prisma.youtubeUploadSubscription.update({
                                where: { id: subscription.id },
                                data: { lastVideoId: video.id },
                            });
                            continue;
                        }

                        await postedVideos.channel.send({
                            content: formatYoutubeUploadMessage(subscription.messageTemplate, video),
                            allowedMentions: { parse: [] },
                        });
                        postedVideos.videoIds.add(video.id);
                        await prisma.youtubeUploadSubscription.update({
                            where: { id: subscription.id },
                            data: { lastVideoId: video.id },
                        });
                    }
                } catch (error) {
                    console.error(
                        `[YouTubeUploads] Failed to check ${subscription.youtubeChannelId} for user ${subscription.userId}:`,
                        error,
                    );
                }
            }
        } catch (error) {
            console.error("[YouTubeUploads] Failed to poll YouTube uploads:", error);
        } finally {
            isChecking = false;
        }
    };

    void checkUploads();
    setInterval(() => void checkUploads(), POLL_INTERVAL_MS);
}
