import { IntegrationContextType, publishConfig } from '#plugins';
import { commandModule, CommandType } from '@sern/handler'
import { ApplicationCommandOptionType, MessageFlags, type TextChannel, ContainerBuilder, PermissionFlagsBits } from 'discord.js';

export default commandModule({
    type: CommandType.Slash,
    description: 'Apply for a position',
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ['Guild'],
            defaultMemberPermissions: PermissionFlagsBits.UseApplicationCommands
        })
    ],
    options: [
        {
            name: 'position',
            description: 'The position you are applying for',
            type: ApplicationCommandOptionType.String,
            required: true,
            autocomplete: true,
            command: {
                execute: async (auto) => {

                }
            }

        }
    ],
    async execute({ interaction }) {

    },
});