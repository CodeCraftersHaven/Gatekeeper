import { commandModule, CommandType } from "@sern/handler";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} from "discord.js";
import type { ContainerBlock } from "@gatekeeper/types";
import { buildFinalContainer } from "#utils";

export default commandModule({
    type: CommandType.StringSelect,
    name: "mb",
    async execute(ctx, { params, deps: { prisma } }) {
        const draftId = params!;
        const blockId = ctx.values[0];

        const draft = await prisma.container.findUnique({ where: { id: draftId } });
        if (!draft || draft.authorId !== ctx.user.id) {
            return ctx.reply({
                content: "❌ Could not find an active draft for you to manage.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
        const index = blocks.findIndex((b) => b.id === blockId);

        if (index === -1) {
            return ctx.reply({
                content: "❌ That block no longer exists.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await ctx.deferUpdate();

        const block = blocks[index]!;
        const previewContainer = buildFinalContainer(draft, { includeDisclaimer: true });

        const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`mba/${draft.id}/${block.id}/up`)
                .setLabel("Move Up")
                .setEmoji("⬆️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(index === 0),
            new ButtonBuilder()
                .setCustomId(`mba/${draft.id}/${block.id}/down`)
                .setLabel("Move Down")
                .setEmoji("⬇️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(index === blocks.length - 1),
            new ButtonBuilder()
                .setCustomId(`mba/${draft.id}/${block.id}/edit`)
                .setLabel(block.type === "separator" ? "Toggle Style" : "Edit")
                .setEmoji(block.type === "separator" ? "🔄" : "✏️")
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(`mba/${draft.id}/${block.id}/delete`)
                .setLabel("Delete")
                .setEmoji("🗑️")
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(`mba/${draft.id}/${block.id}/back`)
                .setLabel("Done")
                .setEmoji("↩️")
                .setStyle(ButtonStyle.Secondary)
        );

        await ctx.editReply({
            flags: MessageFlags.IsComponentsV2,
            components: [previewContainer, controls],
        });
    },
});