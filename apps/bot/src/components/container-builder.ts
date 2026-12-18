import { commandModule, CommandType } from "@sern/handler";
import {
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    SeparatorSpacingSize,
    ActionRowBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    ComponentEmojiResolvable
} from "discord.js";
import { getEmoji } from '#utils';

export default commandModule({
    type: CommandType.Button,
    name: "cb",
    async execute(ctx, { params, deps: { prisma: { container } } }) {
        const i_uid = ctx.message.interactionMetadata?.user.id;
        if (ctx.user.id !== i_uid) {
            return ctx.reply({
                content: "❌ You are not the author of this container.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (params === 'no') {
            return await ctx.update({
                content: 'Cancelled',
                embeds: [],
                components: []
            })
        }
        await ctx.deferUpdate();


        const [guildId, channelId, containerName] = params!.split('/');
        const [text, separator, gallery, section] = await Promise.all([getEmoji('text'), getEmoji('separator'), getEmoji('gallery'), getEmoji('section')]);

        const draft = await container.create({
            data: {
                guildId,
                channelId: channelId === "null" ? null : channelId,
                authorId: ctx.user.id,
                name: containerName,
                blocks: [],
            },
        });

        const editableContainer = new ContainerBuilder()
            .addSeparatorComponents((separator) => {
                return separator.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
            })
            .addTextDisplayComponents((textDisplay) => {
                return textDisplay.setContent("-# This message was sent by admin of this server, not by Gatekeeper bot.");
            });

        const addChoices: Array<{ emoji: ComponentEmojiResolvable; name: string }> = [
            { emoji: text, name: "Text" },
            { emoji: section, name: "Section" },
            { emoji: gallery, name: "Gallery" },
            { emoji: separator, name: "Separator" },
            { emoji: "🎨", name: "Color" },
        ];

        const components = [
            editableContainer,
            new ActionRowBuilder<StringSelectMenuBuilder>({
                components: [new StringSelectMenuBuilder()
                    .setCustomId(`eb/${draft.id}`)
                    .setPlaceholder("➕ Add a component or set accent color...")
                    .setMaxValues(1)
                    .addOptions(
                        addChoices.map(({ emoji, name }) => ({
                            label: name,
                            value: name.toLowerCase(),
                            description: name === "Color" ? "Set container accent color" : `Add a ${name.toLowerCase()} component`,
                            emoji,
                        }))
                    )]
            }),
            new ActionRowBuilder<ButtonBuilder>({
                components: [`✅|Send`, `📩|Save`, `❌|Cancel`].map(button => {
                    const [emoji, name] = button.split('|');
                    return new ButtonBuilder({
                        custom_id: `fb/${draft.id}/${name.toLowerCase().toString()}`,
                        style: emoji === '✅' ? ButtonStyle.Success : ButtonStyle.Danger,
                        label: name.toString(),
                        emoji: emoji.toString()
                    });
                }),
            })
        ];

        await ctx.editReply({
            embeds: [],
            flags: MessageFlags.IsComponentsV2,
            components
        })
    }
})