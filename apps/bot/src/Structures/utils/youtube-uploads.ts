import type { PrismaClient } from "@prisma/client";
import { XMLParser } from "fast-xml-parser";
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
const MAX_FEED_ATTEMPTS = 3;
const MAX_RETRY_AFTER_MS = 30_000;
const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
const YOUTUBE_URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
export const YOUTUBE_SETUP_MESSAGE_MODAL_ID = "youtube-alert-setup-message";
const YOUTUBE_SETUP_MESSAGE_INPUT_ID = "youtube-alert-message-template";
export const DEFAULT_YOUTUBE_UPLOAD_MESSAGE = "🎬 **{video_title}**\n🔗 {video_link}";

type FeedEntry = {
    "yt:videoId"?: string;
    title?: string;
};

type FeedResponse = {
    feed?: {
        entry?: FeedEntry | FeedEntry[];
    };
};

export type YoutubeVideo = {
    id: string;
    title: string;
    url: string;
};

function retryDelay(response: Response, attempt: number) {
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
        const seconds = Number(retryAfter);
        const retryAt = Date.parse(retryAfter);
        const delay = Number.isFinite(seconds)
            ? seconds * 1000
            : Number.isNaN(retryAt)
                ? null
                : retryAt - Date.now();
        if (delay !== null && delay >= 0) return Math.min(delay, MAX_RETRY_AFTER_MS);
    }

    return 1000 * 2 ** attempt;
}

function wait(milliseconds: number) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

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
    const url = new URL("https://www.youtube.com/feeds/videos.xml");
    url.searchParams.set("channel_id", channelId);

    let response: Response | undefined;
    for (let attempt = 0; attempt < MAX_FEED_ATTEMPTS; attempt++) {
        try {
            response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        } catch (error) {
            if (attempt === MAX_FEED_ATTEMPTS - 1) throw error;
            await wait(1000 * 2 ** attempt);
            continue;
        }

        if (response.ok) break;
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt === MAX_FEED_ATTEMPTS - 1) {
            throw new Error(
                `YouTube upload feed returned HTTP ${response.status} for ${channelId} after ${attempt + 1} attempt(s)`,
            );
        }
        await wait(retryDelay(response, attempt));
    }

    if (!response?.ok) {
        throw new Error(`YouTube upload feed request failed for ${channelId}`);
    }

    const data = parser.parse(await response.text()) as FeedResponse;
    const entries = data.feed?.entry;
    if (!entries) return [];

    return (Array.isArray(entries) ? entries : [entries])
        .filter((entry): entry is FeedEntry & { "yt:videoId": string; title: string } =>
            typeof entry["yt:videoId"] === "string" && typeof entry.title === "string"
        )
        .map((entry) => ({
            id: entry["yt:videoId"],
            title: entry.title,
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(entry["yt:videoId"])}`,
        }));
}

export function startYoutubeUploadWatcher(client: Client, prisma: PrismaClient) {
    let isChecking = false;

    const checkUploads = async () => {
        if (isChecking) return;
        isChecking = true;

        try {
            const subscriptions = await prisma.youtubeUploadSubscription.findMany();
            if (subscriptions.length === 0) return;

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

            for (const subscription of subscriptions) {
                if (
                    !entitledUsers.has(subscription.userId) &&
                    !entitledGuilds.has(subscription.guildId) &&
                    !isOwner(subscription.userId)
                ) continue;

                try {
                    const uploads = await getYoutubeUploads(subscription.youtubeChannelId);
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
