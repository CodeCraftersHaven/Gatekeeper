import { commandModule, CommandType } from "@sern/handler";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from "discord.js";
import type { ContainerBlock } from "@gatekeeper/types";
import { buildEditorPayload, buildFinalContainer } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "mba",
    async execute(ctx, { params, deps: { prisma } }) {
        const [draftId, blockId, action] = params!.split("/");

        const draft = await prisma.container.findUnique({ where: { id: draftId } });
        if (!draft || draft.authorId !== ctx.user.id) {
            return ctx.reply({
                content: "❌ Could not find an active draft for you to edit.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (action === "back") {
            await ctx.deferUpdate();
            return ctx.editReply(await buildEditorPayload(draft));
        }

        const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
        const index = blocks.findIndex((b) => b.id === blockId);

        if (index === -1) {
            await ctx.deferUpdate();
            return ctx.editReply(await buildEditorPayload(draft));
        }

        const block = blocks[index]!;

        // Handle Edit Modal for Text, Section, and Gallery (must happen BEFORE deferUpdate!)
        if (action === "edit" && block.type !== "separator") {
            const modal = new ModalBuilder().setCustomId(`em/${draft.id}/${block.type}/${block.id}`);

            if (block.type === "text") {
                modal.setTitle("Edit Text Block").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("content")
                            .setLabel("Markdown Content")
                            .setStyle(TextInputStyle.Paragraph)
                            .setValue(block.content)
                            .setMaxLength(4000)
                            .setRequired(true)
                    )
                );
            } else if (block.type === "section") {
                modal.setTitle("Edit Section").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("texts")
                            .setLabel("Text Lines (separate up to 3 blocks with ||)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setValue(block.texts.join(" || "))
                            .setMaxLength(2000)
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("accessoryUrl")
                            .setLabel("Thumbnail URL, Link URL, or Button ID")
                            .setStyle(TextInputStyle.Short)
                            .setValue(
                                block.accessory?.type === "thumbnail"
                                    ? block.accessory.url
                                    : block.accessory?.type === "button"
                                        ? block.accessory.style === "link"
                                            ? block.accessory.url
                                            : block.accessory.customId
                                        : ""
                            )
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("buttonLabel")
                            .setLabel("Button Label (Leave blank for Thumbnail)")
                            .setStyle(TextInputStyle.Short)
                            .setValue(block.accessory?.type === "button" ? block.accessory.label : "")
                            .setMaxLength(80)
                            .setRequired(false)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("buttonStyle")
                            .setLabel("Style: primary/secondary/success/danger/link")
                            .setStyle(TextInputStyle.Short)
                            .setValue(
                                block.accessory?.type === "button" ? block.accessory.style : "link"
                            )
                            .setMaxLength(9)
                            .setRequired(false)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("altText")
                            .setLabel("Thumbnail Alt Text / Description (Optional)")
                            .setStyle(TextInputStyle.Short)
                            .setValue(
                                block.accessory?.type === "thumbnail"
                                    ? (block.accessory.description ?? "")
                                    : ""
                            )
                            .setMaxLength(1024)
                            .setRequired(false)
                    )
                );
            } else if (block.type === "gallery") {
                modal.setTitle("Edit Media Gallery").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("urls")
                            .setLabel("Image URLs (One per line, max 10)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setValue(block.items.map((i) => i.url).join("\n"))
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("descriptions")
                            .setLabel("Alt Descriptions (Optional, one per line)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setValue(block.items.map((i) => i.description ?? "").join("\n"))
                            .setRequired(false)
                    )
                );
            }

            return ctx.showModal(modal);
        }

        await ctx.deferUpdate();

        if (action === "delete") {
            blocks.splice(index, 1);
            const updated = await prisma.container.update({
                where: { id: draft.id },
                data: { blocks: blocks as any },
            });
            return ctx.editReply(await buildEditorPayload(updated));
        }

        if (action === "up" && index > 0) {
            [blocks[index - 1], blocks[index]] = [blocks[index]!, blocks[index - 1]!];
        } else if (action === "down" && index < blocks.length - 1) {
            [blocks[index + 1], blocks[index]] = [blocks[index]!, blocks[index + 1]!];
        } else if (action === "edit" && block.type === "separator") {
            // Cycle: Divider Small -> Divider Large -> Spacer Small -> Spacer Large
            if (block.divider && block.spacing === "small") {
                block.spacing = "large";
            } else if (block.divider && block.spacing === "large") {
                block.divider = false;
                block.spacing = "small";
            } else if (!block.divider && block.spacing === "small") {
                block.spacing = "large";
            } else {
                block.divider = true;
                block.spacing = "small";
            }
        }

        const updated = await prisma.container.update({
            where: { id: draft.id },
            data: { blocks: blocks as any },
        });

        const newIndex = blocks.findIndex((b) => b.id === blockId);
        const previewContainer = buildFinalContainer(updated, { includeDisclaimer: true });

        const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`mba/${updated.id}/${block.id}/up`)
                .setLabel("Move Up")
                .setEmoji("⬆️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(newIndex === 0),
            new ButtonBuilder()
                .setCustomId(`mba/${updated.id}/${block.id}/down`)
                .setLabel("Move Down")
                .setEmoji("⬇️")
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(newIndex === blocks.length - 1),
            new ButtonBuilder()
                .setCustomId(`mba/${updated.id}/${block.id}/edit`)
                .setLabel(block.type === "separator" ? "Toggle Style" : "Edit")
                .setEmoji(block.type === "separator" ? "🔄" : "✏️")
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(`mba/${updated.id}/${block.id}/delete`)
                .setLabel("Delete")
                .setEmoji("🗑️")
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(`mba/${updated.id}/${block.id}/back`)
                .setLabel("Done")
                .setEmoji("↩️")
                .setStyle(ButtonStyle.Secondary)
        );

        return ctx.editReply({
            flags: MessageFlags.IsComponentsV2,
            components: [previewContainer, controls],
        });
    },
});