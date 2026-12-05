import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, ChannelType, MessageFlags, PermissionFlagsBits, type GuildTextBasedChannel } from 'discord.js';
import { IntegrationContextType, publishConfig, requirePermission } from '#plugins';

const textChannelTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

export default commandModule({
    type: CommandType.Slash,
    description: 'Lock or unlock a channel or the whole server.',
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.ManageChannels,
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ['Guild'],
        }),
        requirePermission('both', [PermissionFlagsBits.ManageChannels]),
    ],
    options: [
        {
            name: 'action',
            description: 'Lock or unlock the selected channels.',
            type: ApplicationCommandOptionType.String,
            required: true,
            choices: [
                { name: 'Lock', value: 'lock' },
                { name: 'Unlock', value: 'unlock' },
            ],
        },
        {
            name: 'scope',
            description: 'Apply the lockdown to one channel or every text channel.',
            type: ApplicationCommandOptionType.String,
            required: true,
            choices: [
                { name: 'This channel', value: 'channel' },
                { name: 'Whole server', value: 'server' },
            ],
        },
        {
            name: 'channel',
            description: 'The channel to lock or unlock when using channel scope.',
            type: ApplicationCommandOptionType.Channel,
            required: false,
        },
    ],
    async execute(ctx) {
        if (!ctx.isSlash() || !ctx.guild) return;

        const action = ctx.interaction.options.getString('action', true) as 'lock' | 'unlock';
        const scope = ctx.interaction.options.getString('scope', true);
        const selectedChannel = ctx.interaction.options.getChannel('channel');
        const channels = scope === 'server'
            ? ctx.guild.channels.cache.filter(channel => textChannelTypes.includes(channel.type))
            : new Map([[selectedChannel?.id ?? ctx.channel?.id, selectedChannel ?? ctx.channel]]);
        const validChannels = [...channels.values()].filter((channel): channel is GuildTextBasedChannel => Boolean(channel?.type === ChannelType.GuildText && 'permissionOverwrites' in channel));

        if (!validChannels.length) {
            return ctx.reply({ content: scope === 'server' ? 'No text channels were found.' : 'Choose a text channel or run this command in one.', flags: MessageFlags.Ephemeral });
        }

        const sendMessages = action === 'unlock' ? null : false;
        const results = await Promise.allSettled(validChannels.map(channel => channel.permissionsFor(ctx.guild!.roles.everyone).has(PermissionFlagsBits.SendMessages)));
        const changed = results.filter(result => result.status === 'fulfilled').length;
        const failed = results.length - changed;
        const label = action === 'lock' ? 'locked' : 'unlocked';
        return ctx.reply({
            content: `${changed} channel${changed === 1 ? '' : 's'} ${label}${failed ? `; ${failed} could not be updated` : ''}.`,
            flags: MessageFlags.Ephemeral,
        });
    },
});