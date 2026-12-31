import { env } from '@gatekeeper/config';
import type { PrismaClient } from '@gatekeeper/database';
import { randomBytes } from 'node:crypto';
import { ChannelType, PermissionFlagsBits, type Guild, type NewsChannel, type TextChannel } from 'discord.js';

export const inviteUrl = (code: string) => `${env.BASE_URL.replace(/\/+$/, '')}/inv?code=${code}`;

export function getOrCreateInviteLink(prisma: PrismaClient, guildId: string, userId = '') {
    return prisma.inviteLink.upsert({
        where: { guildId_userId: { guildId, userId } },
        update: {},
        create: { code: randomBytes(6).toString('base64url'), guildId, userId },
    });
}

const guildLocks = new Map<string, Promise<unknown>>();

function withGuildLock<T>(guildId: string, task: () => Promise<T>): Promise<T> {
    const result = (guildLocks.get(guildId) ?? Promise.resolve()).then(task, task);
    guildLocks.set(guildId, result.catch(() => undefined));
    return result;
}

export async function resolveInviteChannel(guild: Guild, prisma: PrismaClient, channelId: string): Promise<TextChannel | NewsChannel> {
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
        throw new Error('Choose a text or announcement channel for the permanent invite.');
    }
    const settings = await prisma.guild.findUnique({ where: { gID: guild.id } });
    const unverifiedRole = settings?.verifiedRole && settings.nonVerifiedRoleId
        ? guild.roles.cache.get(settings.nonVerifiedRoleId)
        : undefined;
    const visible = [guild.roles.everyone, unverifiedRole]
        .some(role => role && channel.permissionsFor(role).has(PermissionFlagsBits.ViewChannel));
    if (!visible) throw new Error(`<#${channel.id}> must be visible to @everyone, or to the unverified role when verification is set up.`);

    const me = await guild.members.fetchMe();
    if (!me.permissions.has([PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.CreateInstantInvite])
        || !channel.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.CreateInstantInvite])) {
        throw new Error('I need Manage Server, Manage Channels, and Create Invite in that channel to track invites.');
    }
    return channel;
}

async function replaceInvite(guild: Guild, prisma: PrismaClient, channelId: string) {
    const channel = await resolveInviteChannel(guild, prisma, channelId);
    const previous = await prisma.inviteSettings.findUnique({ where: { guildId: guild.id } });
    const invite = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: 'Gatekeeper invite tracking' });
    const data = { enabled: true, channelId: channel.id, inviteCode: invite.code };
    await prisma.inviteSettings.upsert({ where: { guildId: guild.id }, update: data, create: { guildId: guild.id, ...data } });
    await getOrCreateInviteLink(prisma, guild.id);
    if (previous?.inviteCode) await guild.invites.delete(previous.inviteCode).catch(() => undefined);
}

export function enableInviteTracking(guild: Guild, prisma: PrismaClient, channelId?: string) {
    return withGuildLock(guild.id, async () => {
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: guild.id } });
        await replaceInvite(guild, prisma, channelId || settings?.channelId || guild.rulesChannelId || '');
    });
}

export function disableInviteTracking(guild: Guild, prisma: PrismaClient) {
    return withGuildLock(guild.id, async () => {
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: guild.id } });
        if (!settings) return;
        await prisma.inviteSettings.update({ where: { guildId: guild.id }, data: { enabled: false, inviteCode: '' } });
        if (settings.inviteCode) await guild.invites.delete(settings.inviteCode).catch(() => undefined);
    });
}

/** Recreates the permanent invite if it is missing. */
export function syncInviteTracking(guild: Guild, prisma: PrismaClient) {
    return withGuildLock(guild.id, async () => {
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: guild.id } });
        if (!settings?.enabled) return;
        if ((await guild.invites.fetch({ cache: false })).has(settings.inviteCode)) return;
        const configured = await guild.channels.fetch(settings.channelId).catch(() => null);
        await replaceInvite(guild, prisma, configured?.id ?? guild.rulesChannelId ?? '');
    });
}
