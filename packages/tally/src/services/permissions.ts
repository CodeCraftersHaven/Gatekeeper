/**
 * Who may track forms in a server. Admins always can, in any channel. Everyone
 * else needs a grant, which covers the default channel plus the grant's channels.
 */
import { db } from "./db.js";

export interface TallyActor {
    userId: string;
    /** The member's role IDs, including @everyone. */
    roleIds: string[];
    isAdmin: boolean;
    isBotOwner?: boolean;
}

export interface TallyTrackGrant {
    targetId: string;
    isRole: boolean;
    channelIds: string[];
}

export function listTallyTrackGrants(guildId: string): Promise<TallyTrackGrant[]> {
    return db().tallyTrackGrant.findMany({
        where: { guildId },
        select: { targetId: true, isRole: true, channelIds: true },
        orderBy: { targetId: "asc" },
    });
}

/** Adds a member or role; `channelIds` replaces their extra channels when given. */
export async function setTallyTrackGrant(
    guildId: string,
    targetId: string,
    isRole: boolean,
    channelIds?: string[],
): Promise<void> {
    await db().tallyTrackGrant.upsert({
        where: { guildId_targetId: { guildId, targetId } },
        update: { isRole, ...(channelIds ? { channelIds } : {}) },
        create: { guildId, targetId, isRole, channelIds: channelIds ?? [] },
    });
}

/** Removes one grant, or all of the server's grants. Tracked forms stay. */
export async function removeTallyTrackGrants(guildId: string, targetId?: string): Promise<void> {
    await db().tallyTrackGrant.deleteMany({ where: { guildId, ...(targetId ? { targetId } : {}) } });
}

export async function getTallyDefaultChannel(guildId: string): Promise<string | null> {
    const settings = await db().tallyGuildSettings.findUnique({ where: { guildId } });
    return settings?.defaultChannelId ?? null;
}

/** Where a member may send form responses; `channelIds` is null when any channel is allowed. */
export async function getTallyTrackAccess(
    guildId: string,
    actor: TallyActor,
): Promise<{ allowed: boolean; channelIds: string[] | null; defaultChannelId: string | null }> {
    const defaultChannelId = await getTallyDefaultChannel(guildId);
    if (actor.isAdmin) return { allowed: true, channelIds: null, defaultChannelId };

    const grants = await db().tallyTrackGrant.findMany({
        where: { guildId, targetId: { in: [actor.userId, ...actor.roleIds] } },
        select: { channelIds: true },
    });
    const channelIds = grants.length
        ? [...new Set([...(defaultChannelId ? [defaultChannelId] : []), ...grants.flatMap((grant) => grant.channelIds)])]
        : [];
    return { allowed: channelIds.length > 0, channelIds, defaultChannelId };
}

/** Admins manage every form; others only the ones they track. */
export function canManageTallyRoute(
    route: { trackedById: string | null; credentialUserId: string | null },
    actor: { userId: string; isAdmin: boolean },
): boolean {
    return actor.isAdmin || route.trackedById === actor.userId || route.credentialUserId === actor.userId;
}
