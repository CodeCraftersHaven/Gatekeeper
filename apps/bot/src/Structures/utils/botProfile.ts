import type { PrismaClient } from "@gatekeeper/database";
import type { Guild, GuildMember } from "discord.js";

export const BOT_PROFILE_NICKNAME_MAX_LENGTH = 32;
export const BOT_PROFILE_BIO_MAX_LENGTH = 190;

export type BotProfileField = "nickname" | "avatar" | "banner" | "bio";
export const BOT_PROFILE_FIELDS = ["nickname", "avatar", "banner", "bio"] as const satisfies readonly BotProfileField[];

/** `null` clears the field back to its Discord default; `undefined` leaves it untouched. */
export type BotProfileChanges = {
    nickname?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    bio?: string | null;
};

export function isValidBotProfileImageUrl(value: string) {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

/** Returns an error message describing the first invalid field, or `null` when every provided field is valid. */
export function validateBotProfileChanges(changes: BotProfileChanges): string | null {
    if (changes.nickname != null && (changes.nickname.length < 1 || changes.nickname.length > BOT_PROFILE_NICKNAME_MAX_LENGTH)) {
        return `The nickname must be between 1 and ${BOT_PROFILE_NICKNAME_MAX_LENGTH} characters.`;
    }
    if (changes.bio != null && changes.bio.length > BOT_PROFILE_BIO_MAX_LENGTH) {
        return `The about me text must be ${BOT_PROFILE_BIO_MAX_LENGTH} characters or fewer.`;
    }
    if (changes.avatarUrl != null && !isValidBotProfileImageUrl(changes.avatarUrl)) {
        return "The avatar must be a direct http(s):// image URL.";
    }
    if (changes.bannerUrl != null && !isValidBotProfileImageUrl(changes.bannerUrl)) {
        return "The banner must be a direct http(s):// image URL.";
    }
    return null;
}

/**
 * Applies a per-server nickname/avatar/banner/bio to the bot's own guild member profile and records the
 * result so it can be shown back on `/bot-profile view` without needing to re-fetch Discord (`bio` in
 * particular is write-only and is never included in cached member data).
 */
export async function applyBotProfile(
    guild: Guild,
    prisma: PrismaClient,
    changes: BotProfileChanges,
    updatedBy: string,
): Promise<GuildMember> {
    const member = await guild.members.editMe({
        ...(changes.nickname !== undefined ? { nick: changes.nickname } : {}),
        ...(changes.avatarUrl !== undefined ? { avatar: changes.avatarUrl } : {}),
        ...(changes.bannerUrl !== undefined ? { banner: changes.bannerUrl } : {}),
        ...(changes.bio !== undefined ? { bio: changes.bio } : {}),
    });

    await prisma.botProfileSettings.upsert({
        where: { gID: guild.id },
        update: {
            ...(changes.nickname !== undefined ? { nickname: changes.nickname ?? "" } : {}),
            ...(changes.avatarUrl !== undefined ? { avatarUrl: changes.avatarUrl ?? "" } : {}),
            ...(changes.bannerUrl !== undefined ? { bannerUrl: changes.bannerUrl ?? "" } : {}),
            ...(changes.bio !== undefined ? { bio: changes.bio ?? "" } : {}),
            updatedBy,
        },
        create: {
            gID: guild.id,
            nickname: changes.nickname ?? "",
            avatarUrl: changes.avatarUrl ?? "",
            bannerUrl: changes.bannerUrl ?? "",
            bio: changes.bio ?? "",
            updatedBy,
        },
    });

    return member;
}
