import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import type { PrismaClient } from "@gatekeeper/database";
import { createTallyClient, type TallyClient } from "./tallyClient.js";
import { decryptTallyApiKey } from "./tallyCredentials.js";

export async function openTallyAccount(
    prisma: PrismaClient,
    userId: string,
    credentialId: string,
): Promise<TallyClient | null> {
    const credential = await prisma.tallyCredential.findFirst({
        where: { id: credentialId, ownerId: userId, proEnabled: true },
        select: { encryptedKey: true },
    });
    return credential ? createTallyClient(decryptTallyApiKey(credential.encryptedKey)) : null;
}

const CONFIRM_TTL_MS = 5 * 60_000;
const pendingActions = new Map<string, { userId: string; expiresAt: number; run: () => Promise<string> }>();

export function buildTallyConfirmation(userId: string, run: () => Promise<string>) {
    const now = Date.now();
    for (const [token, pending] of pendingActions) {
        if (pending.expiresAt <= now) pendingActions.delete(token);
    }

    const token = randomUUID();
    pendingActions.set(token, { userId, expiresAt: now + CONFIRM_TTL_MS, run });
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`tally-confirm/${token}/yes`).setLabel("Confirm").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`tally-confirm/${token}/no`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
    );
}

export function consumeTallyConfirmation(token: string, userId: string): (() => Promise<string>) | null {
    const pending = pendingActions.get(token);
    if (!pending || pending.userId !== userId) return null;
    pendingActions.delete(token);
    return pending.expiresAt > Date.now() ? pending.run : null;
}
