import { commandModule, CommandType } from '@sern/handler';
import { forgetInviteData } from '@gatekeeper/database';
import { ownerOnly } from '#plugins';

export default commandModule({
    type: CommandType.Text,
    description: 'Erase a user\'s invite data by user ID.',
    plugins: [ownerOnly()],
    async execute(ctx, { deps }) {
        const userId = ctx.options[0];
        const reply = (content: string) => ctx.message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });

        if (!userId || !/^\d{17,20}$/.test(userId)) return reply('Usage: `&forget-invite <userId>`');
        const removed = await forgetInviteData(deps.prisma, userId);
        return reply(removed
            ? 'Invite data erased. Past invite counts stay, and a scrambled fingerprint stops a rejoin being counted twice.'
            : 'No invite tracking data was found for that user.');
    },
});
