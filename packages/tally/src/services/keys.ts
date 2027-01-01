import { env } from "@gatekeeper/config";
import { decryptTallyKey, encryptTallyKey, parseTallyEncryptionKey } from "../helpers/crypto.js";
import { verifyTallyApiKey } from "../helpers/forms.js";
import { fetchTallyPlan } from "../helpers/plan.js";
import { db } from "./db.js";

export type TallyKeyAccess = "owner" | "members" | "everyone";

export function encryptTallyApiKey(apiKey: string): string {
    return encryptTallyKey(apiKey, env.TALLY_ENCRYPTION_KEY);
}

export function decryptTallyApiKey(encrypted: string): string {
    return decryptTallyKey(encrypted, env.TALLY_ENCRYPTION_KEY);
}

export async function getSavedTallyApiKey(credentialId: string): Promise<string | null> {
    const credential = await db().tallyCredential.findUnique({
        where: { id: credentialId },
        select: { encryptedKey: true },
    });
    return credential ? decryptTallyApiKey(credential.encryptedKey) : null;
}

/** The user's own decrypted key, only if Pro features are on for it. */
export async function getTallyAccountKey(userId: string, credentialId: string): Promise<string | null> {
    const credential = await db().tallyCredential.findFirst({
        where: { id: credentialId, ownerId: userId, proEnabled: true },
        select: { encryptedKey: true },
    });
    return credential ? decryptTallyApiKey(credential.encryptedKey) : null;
}

export async function migrateLegacyTallyKey(userId: string): Promise<void> {
    await db().$transaction(async (tx) => {
        const profile = await tx.user.findUnique({
            where: { id: userId },
            select: { tallyApiKeyEncrypted: true },
        });
        if (!profile?.tallyApiKeyEncrypted) {
            await tx.tallyFormRoute.updateMany({
                where: { credentialUserId: userId, credentialId: null },
                data: { credentialUserId: null },
            });
            return;
        }

        const credential = await tx.tallyCredential.upsert({
            where: { id: `legacy-${userId}` },
            update: {},
            create: {
                id: `legacy-${userId}`,
                ownerId: userId,
                nickname: `Legacy key (${userId})`,
                encryptedKey: profile.tallyApiKeyEncrypted,
            },
        });
        await tx.tallyFormRoute.updateMany({
            where: { credentialUserId: userId, credentialId: null },
            data: { credentialId: credential.id },
        });
        await tx.user.updateMany({
            where: { id: userId, tallyApiKeyEncrypted: profile.tallyApiKeyEncrypted },
            data: { tallyApiKeyEncrypted: null },
        });
    });
}

export async function saveTallyApiKey(
    profile: { id: string; username: string; avatar: string | null },
    apiKey: string,
    nickname: string,
    access: TallyKeyAccess,
    allowedUsers: string[],
): Promise<string> {
    const normalizedKey = apiKey.trim();
    parseTallyEncryptionKey(env.TALLY_ENCRYPTION_KEY);
    await verifyTallyApiKey(normalizedKey);
    const encrypted = encryptTallyApiKey(normalizedKey);

    return db().$transaction(async (tx) => {
        await tx.user.upsert({
            where: { id: profile.id },
            update: {},
            create: profile,
        });
        const credential = await tx.tallyCredential.create({
            data: { ownerId: profile.id, nickname, encryptedKey: encrypted, access, allowedUsers },
        });
        return credential.id;
    });
}

export async function removeSavedTallyApiKey(userId: string, credentialId: string): Promise<boolean> {
    const result = await db().$transaction(async (tx) => {
        const credential = await tx.tallyCredential.findFirst({
            where: { id: credentialId, ownerId: userId },
            select: { id: true },
        });
        if (!credential) return 0;
        await tx.tallyFormRoute.updateMany({
            where: { credentialId: credential.id },
            data: { credentialId: null, credentialUserId: null, proEnabled: false },
        });
        return (await tx.tallyCredential.deleteMany({
            where: { id: credential.id, ownerId: userId },
        })).count;
    });
    return result > 0;
}

/** Autocomplete choices for the user's saved keys; `proOnly` limits them to keys with Pro features on. */
export async function tallyCredentialChoices(
    userId: string,
    search: string,
    { proOnly = false }: { proOnly?: boolean } = {},
): Promise<{ name: string; value: string }[]> {
    await migrateLegacyTallyKey(userId);
    const credentials = await db().tallyCredential.findMany({
        where: {
            ownerId: userId,
            ...(proOnly ? { proEnabled: true } : {}),
            nickname: { contains: search, mode: "insensitive" },
        },
        orderBy: { nickname: "asc" },
        take: 25,
        select: { id: true, nickname: true },
    });
    return credentials.map((credential) => ({ name: credential.nickname, value: credential.id }));
}

export async function findOwnTallyKey(
    userId: string,
    credentialId: string,
): Promise<{ id: string; access: string; allowedUsers: string[] } | null> {
    return db().tallyCredential.findFirst({
        where: { id: credentialId, ownerId: userId },
        select: { id: true, access: true, allowedUsers: true },
    });
}

export async function countTallyKeys(userId: string): Promise<number> {
    return db().tallyCredential.count({ where: { ownerId: userId } });
}

export async function setTallyKeyAccess(userId: string, credentialId: string, access: TallyKeyAccess): Promise<void> {
    await db().tallyCredential.updateMany({ where: { id: credentialId, ownerId: userId }, data: { access } });
}

export async function setTallyKeyMember(
    userId: string,
    credentialId: string,
    memberId: string,
    allowed: boolean,
): Promise<void> {
    const credential = await findOwnTallyKey(userId, credentialId);
    if (!credential) return;
    const allowedUsers = allowed
        ? [...new Set([...credential.allowedUsers, memberId])]
        : credential.allowedUsers.filter((id) => id !== memberId);
    await db().tallyCredential.updateMany({ where: { id: credentialId, ownerId: userId }, data: { allowedUsers } });
}

/** Turning Pro on checks the key's plan with Tally first, and throws if that check fails. */
export async function setTallyKeyPro(
    userId: string,
    credentialId: string,
    enabled: boolean,
): Promise<"updated" | "missing" | "free"> {
    if (!(await findOwnTallyKey(userId, credentialId))) return "missing";
    if (enabled) {
        const apiKey = await getSavedTallyApiKey(credentialId);
        if (!apiKey || await fetchTallyPlan(apiKey) === "FREE") return "free";
    }
    await db().tallyCredential.updateMany({
        where: { id: credentialId, ownerId: userId },
        data: { proEnabled: enabled },
    });
    return "updated";
}

export function canUseTallyCredential(
    credential: { ownerId: string; access: string; allowedUsers: string[] },
    userId: string,
): boolean {
    return credential.ownerId === userId ||
        credential.access === "everyone" ||
        (credential.access === "members" && credential.allowedUsers.includes(userId));
}
