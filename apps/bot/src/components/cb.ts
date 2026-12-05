import { commandModule, CommandType } from "@sern/handler";
import {
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    SeparatorSpacingSize,
    ActionRowBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder
} from "discord.js";
import { getEmoji } from '#utils';

export default commandModule({
    type: CommandType.Button,
    async execute(ctx, { params, deps: { prisma } }) {
        await ctx.deferUpdate();

        if (params === 'no') {
            await ctx.update({
                content: 'Cancelled',
                embeds: [],
                components: []
            })
        }
        const [guildId, channelId, containerName] = params!.split('/');
        const [text, separator, gallery, section] = await Promise.all([getEmoji('text'), getEmoji('separator'), getEmoji('gallery'), getEmoji('section')]);

        const editableContainer = new ContainerBuilder()
            .addSeparatorComponents((separator) => {
                return separator.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
            })
            .addTextDisplayComponents((textDisplay) => {
                return textDisplay.setContent("-# This message was sent by admin of this server, not by Gatekeeper bot.");
            });

        const components = [
            editableContainer,
            new ActionRowBuilder<StringSelectMenuBuilder>({
                components: [
                    new StringSelectMenuBuilder({
                        custom_id: `eb/${containerName}`,
                        max_values: 1,
                        options: [`${text}|Text`, `${section}|Section`, `${gallery}|Gallery`, `${separator}|Separator`, `🎨|Color`].map(choice => {
                            const [emoji, name] = choice.split('|');
                            return {
                                label: name,
                                value: name.toLowerCase(),
                                description: `Add ${name.toLowerCase()}`,
                                emoji: { name: emoji }
                            }
                        })
                    })
                ]
            }),

            new ActionRowBuilder<ButtonBuilder>({
                components: [`✅|Send`, `📩|Save`, `❌|Cancel`].map(button => {
                    const [emoji, name] = button.split('|');
                    return new ButtonBuilder({
                        custom_id: `fb/${name.toLowerCase().toString()}`,
                        style: emoji === '✅' ? ButtonStyle.Success : ButtonStyle.Danger,
                        label: name.toString(),
                        emoji: emoji.toString()
                    });
                }),
            })
        ];

        await ctx.update({
            embeds: [],
            flags: MessageFlags.IsComponentsV2,
            components
        })
    }
})