import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import {
    LabelBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import { env } from "@gatekeeper/config";
import type { PrismaClient } from "@gatekeeper/database";
import { verifyTallyApiKey } from "./tallyApi.js";

const KEY_VERSION = "v1";
const KEY_IV_BYTES = 12;

export const TALLY_API_KEY_INSTRUCTIONS = [
    "**Create or retrieve your Tally API key:**",
    "1. Go to https://tally.so/settings.",
    "2. Sign in.",
    "3. Click **API keys** at the top.",
    "4. Create a new API key.",
    "5. Copy it before it disappears.",
].join("\n");

function getEncryptionKey(): Buffer {
    const key = env.TALLY_ENCRYPTION_KEY.trim();
    if (!/^[\da-fA-F]{64}$/.test(key)) {
        throw new Error(
            "Saved Tally keys are unavailable until TALLY_ENCRYPTION_KEY is configured as 64 hexadecimal characters.",
        );
    }

    return Buffer.from(key, "hex");
}

export function encryptTallyApiKey(apiKey: string): string {
    const key = getEncryptionKey();
    const iv = randomBytes(KEY_IV_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([
        cipher.update(apiKey.trim(), "utf8"),
        cipher.final(),
    ]);

    return [
        KEY_VERSION,
        iv.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
        ciphertext.toString("base64url"),
    ].join(".");
}

export function decryptTallyApiKey(encrypted: string): string {
    const [version, encodedIv, encodedTag, encodedCiphertext, ...extra] = encrypted.split(".");
    if (
        version !== KEY_VERSION ||
        !encodedIv ||
        !encodedTag ||
        encodedCiphertext === undefined ||
        extra.length > 0
    ) {
        throw new Error("Saved Tally API key has an unsupported encrypted format.");
    }

    const key = getEncryptionKey();
    try {
        const decipher = createDecipheriv(
            "aes-256-gcm",
            key,
            Buffer.from(encodedIv, "base64url"),
        );
        decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
        return Buffer.concat([
            decipher.update(Buffer.from(encodedCiphertext, "base64url")),
            decipher.final(),
        ]).toString("utf8");
    } catch {
        throw new Error(
            "Saved Tally API key could not be decrypted. Save a replacement with `/tally-key save`.",
        );
    }
}

export async function getSavedTallyApiKey(
    prisma: PrismaClient,
    credentialId: string,
): Promise<string | null> {
    const credential = await prisma.tallyCredential.findUnique({
        where: { id: credentialId },
        select: { encryptedKey: true },
    });
    return credential
        ? decryptTallyApiKey(credential.encryptedKey)
        : null;
}

export async function migrateLegacyTallyKey(prisma: PrismaClient, userId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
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
    prisma: PrismaClient,
    profile: { id: string; username: string; avatar: string | null },
    apiKey: string,
    nickname: string,
    access: "owner" | "members" | "everyone",
    allowedUsers: string[],
): Promise<string> {
    const normalizedKey = apiKey.trim();
    getEncryptionKey();
    await verifyTallyApiKey(normalizedKey);
    const encrypted = encryptTallyApiKey(normalizedKey);

    return prisma.$transaction(async (tx) => {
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

export async function removeSavedTallyApiKey(
    prisma: PrismaClient,
    userId: string,
    credentialId: string,
): Promise<boolean> {
    const result = await prisma.$transaction(async (tx) => {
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

export async function tallyCredentialChoices(
    prisma: PrismaClient,
    userId: string,
    search: string,
): Promise<{ name: string; value: string }[]> {
    await migrateLegacyTallyKey(prisma, userId);
    const credentials = await prisma.tallyCredential.findMany({
        where: {
            ownerId: userId,
            nickname: { contains: search, mode: "insensitive" },
        },
        orderBy: { nickname: "asc" },
        take: 25,
        select: { id: true, nickname: true },
    });
    return credentials.map((credential) => ({ name: credential.nickname, value: credential.id }));
}

export function buildTallyApiKeyModal(
    customId: string,
    title: string,
    placeholder = "One-time only; not saved, logged, or echoed back",
    withNickname = false,
): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId("api-key")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(512)
        .setPlaceholder(placeholder);

    const modal = new ModalBuilder()
        .setCustomId(customId)
        .setTitle(title)
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Tally API key")
                .setTextInputComponent(input),
        );
    if (withNickname) {
        modal.addLabelComponents(
            new LabelBuilder()
                .setLabel("Key nickname")
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId("nickname")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(40),
                ),
        );
    }
    return modal;
}

interface PendingFormSetup {
    userId: string;
    guildId: string;
    formId: string;
    channelId: string | null;
    expiresAt: number;
}

const pendingFormSetups = new Map<string, PendingFormSetup>();
const PENDING_FORM_SETUP_TTL_MS = 10 * 60_000;

export function buildOneTimeFormSetupModal(
    input: Omit<PendingFormSetup, "expiresAt">,
): ModalBuilder {
    const now = Date.now();
    for (const [id, pending] of pendingFormSetups) {
        if (pending.expiresAt <= now) pendingFormSetups.delete(id);
    }

    const token = randomUUID();
    pendingFormSetups.set(token, {
        ...input,
        expiresAt: now + PENDING_FORM_SETUP_TTL_MS,
    });

    return buildTallyApiKeyModal(
        `tally-set-form-key/${token}`,
        "One-time Tally API key",
    );
}

export function consumePendingFormSetup(
    token: string,
    userId: string,
    guildId: string,
): Omit<PendingFormSetup, "expiresAt"> | null {
    const pending = pendingFormSetups.get(token);
    pendingFormSetups.delete(token);
    if (
        !pending ||
        pending.expiresAt <= Date.now() ||
        pending.userId !== userId ||
        pending.guildId !== guildId
    ) {
        return null;
    }

    const { expiresAt: _expiresAt, ...setup } = pending;
    return setup;
}
