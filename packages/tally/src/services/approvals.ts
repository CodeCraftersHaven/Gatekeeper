import { db } from "./db.js";
import { getSavedTallyApiKey, migrateLegacyTallyKey } from "./keys.js";

const APPROVAL_TTL_MS = 10 * 60_000;

/**
 * The form behind a refresh panel, with its saved key if any, or null if the panel is outdated.
 * Omit `messageId` when the interaction isn't tied to the panel message.
 */
export async function getTallyPanelRoute(
    routeId: string,
    panel: { guildId: string | null; channelId: string | null; messageId?: string },
) {
    const find = async () => {
        const route = await db().tallyFormRoute.findUnique({ where: { id: routeId }, include: { credential: true } });
        return route &&
            route.guildId === panel.guildId &&
            route.setupChannelId === panel.channelId &&
            (panel.messageId === undefined || route.setupMessageId === panel.messageId)
            ? route
            : null;
    };

    const route = await find();
    if (!route || route.credentialId || !route.credentialUserId) return route;
    await migrateLegacyTallyKey(route.credentialUserId);
    return find();
}

/** Records a request and has `post` notify the owner. Nothing is kept if posting fails. */
export async function requestTallyApproval(
    input: { routeId: string; credentialId: string; ownerId: string; requesterId: string; channelId: string },
    post: (requestId: string) => Promise<string>,
): Promise<"sent" | "pending" | "failed"> {
    const existing = await db().tallyRefreshRequest.findFirst({
        where: {
            routeId: input.routeId,
            credentialId: input.credentialId,
            requesterId: input.requesterId,
            status: "pending",
            expiresAt: { gt: new Date() },
        },
        select: { id: true },
    });
    if (existing) return "pending";

    const request = await db().tallyRefreshRequest.create({
        data: { ...input, expiresAt: new Date(Date.now() + APPROVAL_TTL_MS) },
    });
    try {
        const messageId = await post(request.id);
        await db().tallyRefreshRequest.update({ where: { id: request.id }, data: { messageId } });
        return "sent";
    } catch {
        await db().tallyRefreshRequest.deleteMany({ where: { id: request.id } });
        return "failed";
    }
}

/** Checks and consumes the owner's answer to a request. */
export async function answerTallyApproval(
    input: {
        requestId: string;
        approve: boolean;
        userId: string;
        guildId: string | null;
        channelId: string | null;
        messageId: string;
    },
    requesterHasAccess: (requesterId: string) => Promise<boolean>,
): Promise<{ error: string } | { routeId: string; credentialId: string }> {
    const request = await db().tallyRefreshRequest.findUnique({
        where: { id: input.requestId },
        include: { route: true, credential: true },
    });
    if (!request || request.ownerId !== input.userId || request.credential.ownerId !== input.userId) {
        return { error: "Only the key owner can respond to this approval request." };
    }
    if (
        request.channelId !== input.channelId ||
        request.messageId !== input.messageId ||
        request.route.guildId !== input.guildId ||
        request.route.setupChannelId !== input.channelId ||
        request.route.credentialId !== request.credentialId
    ) {
        return { error: "This approval request is no longer valid." };
    }
    if (input.approve && !(await requesterHasAccess(request.requesterId))) {
        return { error: "The requester no longer has access to this channel." };
    }

    const claimed = await db().tallyRefreshRequest.updateMany({
        where: {
            id: request.id,
            status: "pending",
            expiresAt: { gt: new Date() },
            route: { credentialId: request.credentialId, setupChannelId: input.channelId },
        },
        data: { status: input.approve ? "approved" : "denied" },
    });
    return claimed.count === 1
        ? { routeId: request.routeId, credentialId: request.credentialId }
        : { error: "This request has expired or was already handled." };
}

/** The key for an approved refresh, re-checking that the form still uses it. */
export async function getApprovedTallyKey(
    approval: { routeId: string; credentialId: string },
    channelId: string | null,
): Promise<{ apiKey: string } | { error: string }> {
    const route = await db().tallyFormRoute.findUnique({
        where: { id: approval.routeId },
        select: { credentialId: true, setupChannelId: true },
    });
    if (!route || route.credentialId !== approval.credentialId || route.setupChannelId !== channelId) {
        return { error: "The form configuration changed; no refresh was performed." };
    }
    const apiKey = await getSavedTallyApiKey(approval.credentialId);
    return apiKey ? { apiKey } : { error: "The saved key is no longer available." };
}
