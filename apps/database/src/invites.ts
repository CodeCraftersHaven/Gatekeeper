import type { PrismaClient } from '@prisma/client';
import { env } from '@gatekeeper/config';
import { createHmac } from 'node:crypto';

export function forgottenMemberId(guildId: string, userId: string) {
    const hash = createHmac('sha256', env.JWT_SECRET).update(`invite-member:${guildId}.${userId}`).digest('hex');
    return `deleted-${hash}`;
}

export function forgetInviteJoin(prisma: PrismaClient, guildId: string, userId: string) {
    return prisma.inviteJoin.updateMany({
        where: { guildId, memberId: userId },
        data: { memberId: forgottenMemberId(guildId, userId) },
    });
}

export async function forgetInviteData(prisma: PrismaClient, userId: string) {
    if (!/^\d{17,20}$/.test(userId)) throw new Error('A Discord user ID is required.');
    const joins = await prisma.inviteJoin.findMany({ where: { memberId: userId } });
    for (const { guildId } of joins) await forgetInviteJoin(prisma, guildId, userId);
    const links = await prisma.inviteLink.deleteMany({ where: { userId } });
    const invited = await prisma.inviteJoin.updateMany({ where: { inviterId: userId }, data: { inviterId: null, code: null } });
    return joins.length + links.count + invited.count;
}
