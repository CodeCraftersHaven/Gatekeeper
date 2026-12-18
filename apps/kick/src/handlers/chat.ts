import { prisma } from "@gatekeeper/database";
import { builtInCommands } from "../commands/index.js";
import { sendChatMessage } from "../lib/client.js";

interface KickBadge {
    type?: string;
}

interface KickChatMessageEvent {
    message_id?: string;
    content?: string;
    broadcaster?: {
        user_id?: number;
        username?: string;
        channel_slug?: string;
    };
    sender?: {
        user_id?: number;
        username?: string;
        identity?: {
            badges?: KickBadge[];
        };
    };
}

const commandCooldowns = new Map<string, number>();

function hasModBadge(event: KickChatMessageEvent): boolean {
    const senderId = event.sender?.user_id;
    const broadcasterId = event.broadcaster?.user_id;
    if (senderId && broadcasterId && senderId === broadcasterId) return true;

    const badges = event.sender?.identity?.badges ?? [];
    return badges.some(
        (badge) => badge.type === "broadcaster" || badge.type === "moderator"
    );
}

export async function handleChatMessage(payload: unknown): Promise<void> {
    if (!payload || typeof payload !== "object") return;

    const event = payload as KickChatMessageEvent;
    const broadcasterUserId = event.broadcaster?.user_id;
    const messageId = event.message_id;
    const senderUserId = event.sender?.user_id;
    const senderUsername = event.sender?.username ?? "there";
    const content = event.content?.trim();

    if (!broadcasterUserId || !messageId || !senderUserId || !content) return;

    // Prevent reply loops if KICK_BOT_USER_ID is configured
    const botUserId = Number(process.env.KICK_BOT_USER_ID);
    if (Number.isFinite(botUserId) && botUserId > 0 && senderUserId === botUserId) {
        return;
    }

    const channel = await prisma.kickChannel.findUnique({
        where: { broadcasterUserId },
    });

    if (!channel || !channel.botEnabled) return;

    const prefix = channel.commandPrefix || "!";
    if (!content.startsWith(prefix)) return;

    const withoutPrefix = content.slice(prefix.length).trim();
    if (!withoutPrefix) return;

    const [rawTrigger, ...args] = withoutPrefix.split(/\s+/);
    const trigger = rawTrigger?.toLowerCase();
    if (!trigger) return;

    const isModOrBroadcaster = hasModBadge(event);
    const mode = channel.postMode === "USER" ? "user" : "bot";

    const reply = async (text: string) => {
        await sendChatMessage({
            broadcasterUserId,
            content: text,
            replyToMessageId: messageId,
            mode,
        });
    };

    const builtIn = builtInCommands.get(trigger);
    if (builtIn) {
        if (builtIn.modOnly && !isModOrBroadcaster) return;

        await builtIn.execute({
            broadcasterUserId,
            channelId: channel.id,
            messageId,
            senderUserId,
            senderUsername,
            isModOrBroadcaster,
            args,
            reply,
        });
        return;
    }

    const customCmd = await prisma.kickCommand.findUnique({
        where: {
            channelId_trigger: {
                channelId: channel.id,
                trigger,
            },
        },
    });

    if (!customCmd || !customCmd.enabled) return;
    if (customCmd.modOnly && !isModOrBroadcaster) return;

    const cooldownKey = `${channel.id}:${trigger}`;
    const now = Date.now();
    const lastUsed = commandCooldowns.get(cooldownKey) ?? 0;
    if (now - lastUsed < customCmd.cooldownSec * 1000) return;

    commandCooldowns.set(cooldownKey, now);

    await reply(customCmd.response);

    await prisma.kickCommand
        .update({
            where: { id: customCmd.id },
            data: { usageCount: { increment: 1 } },
        })
        .catch((err) => {
            console.error(`[KickChat] Failed incrementing usage for ${customCmd.id}:`, err);
        });
}
