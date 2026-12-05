import { commandModule, CommandType } from '@sern/handler';
import { IntegrationContextType, publishConfig } from '#plugins';
import { verificationPasswordChangeModal } from '#utils';
import { GuildMember, MessageFlags, PermissionFlagsBits } from 'discord.js';

export default commandModule({
    type: CommandType.Slash,
    name: 'verification-password',
    description: 'Change this server\'s verification password.',
    plugins: [publishConfig({ defaultMemberPermissions: PermissionFlagsBits.Administrator, contexts: [IntegrationContextType.GUILD], integrationTypes: ['Guild'] })],
    async execute(ctx) {
        if (!ctx.inGuild || !ctx.guildId) return ctx.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        if (!(ctx.member as GuildMember).permissions.has(PermissionFlagsBits.Administrator)) return ctx.reply({ content: 'Administrator permission is required to change the verification password.', flags: MessageFlags.Ephemeral });
        return ctx.interaction.showModal(verificationPasswordChangeModal());
    },
});