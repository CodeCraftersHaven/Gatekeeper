import { PremiumProvider, type PrismaClient } from "@prisma/client";
import { env } from "@gatekeeper/config";
import type { Client, Entitlement } from "discord.js";
import { SKUType } from "discord-api-types/v10";

const SKU_CACHE_MS = 10 * 60 * 1000;
let premiumSkuCache: { ids: Set<string>; expiresAt: number } | null = null;
let premiumSkuFetch: Promise<Set<string>> | null = null;

export function isOwner(userId: string) {
    return env.OWNER_IDS.split(",").some((id) => id.trim() === userId);
}

export async function getPremiumSkuIds(client: Client) {
    if (premiumSkuCache && premiumSkuCache.expiresAt > Date.now()) {
        return premiumSkuCache.ids;
    }

    const fetch = premiumSkuFetch ??= client.application!.fetchSKUs().then((skus) => {
        const ids = new Set(
            [...skus.values()]
                .filter((sku) => sku.type === SKUType.Subscription)
                .map((sku) => sku.id),
        );
        premiumSkuCache = { ids, expiresAt: Date.now() + SKU_CACHE_MS };
        return ids;
    });

    try {
        return await fetch;
    } finally {
        if (premiumSkuFetch === fetch) premiumSkuFetch = null;
    }
}

export async function hasPremiumAccess(prisma: PrismaClient, userId: string, guildId?: string) {
    if (isOwner(userId)) return true;

    return Boolean(await prisma.premiumEntitlement.findFirst({
        where: {
            active: true,
            AND: [
                { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
                { OR: [{ userId }, ...(guildId ? [{ guildId }] : [])] },
            ],
        },
        select: { id: true },
    }));
}

export async function syncDiscordEntitlement(
    client: Client,
    prisma: PrismaClient,
    entitlement: Entitlement,
    active: boolean,
) {
    if (!(await getPremiumSkuIds(client)).has(entitlement.skuId)) return;
    const scope = entitlement.guildId
        ? { userId: null, guildId: entitlement.guildId }
        : entitlement.userId
            ? { userId: entitlement.userId, guildId: null }
            : null;
    if (!scope) return;

    await prisma.premiumEntitlement.upsert({
        where: {
            provider_externalId: {
                provider: PremiumProvider.DISCORD,
                externalId: entitlement.id,
            },
        },
        update: {
            ...scope,
            active,
            expiresAt: entitlement.endsTimestamp ? new Date(entitlement.endsTimestamp) : null,
        },
        create: {
            ...scope,
            provider: PremiumProvider.DISCORD,
            externalId: entitlement.id,
            active,
            expiresAt: entitlement.endsTimestamp ? new Date(entitlement.endsTimestamp) : null,
        },
    });
}
