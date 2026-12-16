import { commandModule, CommandType } from "@sern/handler";
import {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags,
} from "discord.js";
import { randomUUID } from "node:crypto";
import type { ContainerBlock } from "@gatekeeper/types";
import { buildEditorPayload } from "#utils";

export default commandModule({
    type: CommandType.StringSelect,
    async execute(ctx, { params, deps: { prisma } }) {
        const draftId = params!;
        const choice = ctx.values[0];

        const draft = await prisma.container.findUnique({ where: { id: draftId } });
        if (!draft) {
            return ctx.reply({
                content: "❌ This container draft no longer exists.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (draft.authorId !== ctx.user.id) {
            return ctx.reply({
                content: "❌ Only the creator of this container can edit it.",
                flags: MessageFlags.Ephemeral,
            });
        }

        // Separator doesn't need a modal—add it immediately and refresh the preview!
        if (choice === "separator") {
            await ctx.deferUpdate();

            const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
            blocks.push({
                id: randomUUID().slice(0, 8),
                type: "separator",
                divider: true,
                spacing: "small",
            });

            const updated = await prisma.container.update({
                where: { id: draft.id },
                data: { blocks: blocks as any },
            });

            return ctx.editReply(await buildEditorPayload(updated));
        }

        // For Text, Section, Gallery, and Color -> build the matching Modal
        const modal = new ModalBuilder().setCustomId(`em/${draft.id}/${choice}`);

        switch (choice) {
            case "text": {
                modal.setTitle("Add Text Block").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("content")
                            .setLabel("Markdown Content")
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder("# Heading\nSupports full Discord markdown, links, and lists...")
                            .setMaxLength(4000)
                            .setRequired(true)
                    )
                );
                break;
            }

            case "section": {
                modal.setTitle("Add Section (Text + Accessory)").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("texts")
                            .setLabel("Text Lines (separate up to 3 blocks with ||)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder("## Title\nBody text here || Optional second text block")
                            .setMaxLength(2000)
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("accessoryUrl")
                            .setLabel("Thumbnail Image URL or Link Button URL")
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("https://example.com/image.png")
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("buttonLabel")
                            .setLabel("Button Label (Leave blank for Thumbnail)")
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("e.g. Visit Website (if filled, accessory is a link button)")
                            .setMaxLength(80)
                            .setRequired(false)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("altText")
                            .setLabel("Thumbnail Alt Text / Description (Optional)")
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("Accessible description for screen readers")
                            .setMaxLength(1024)
                            .setRequired(false)
                    )
                );
                break;
            }

            case "gallery": {
                modal.setTitle("Add Media Gallery").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("urls")
                            .setLabel("Image URLs (One per line, max 10)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder("https://example.com/1.png\nhttps://example.com/2.png")
                            .setRequired(true)
                    ),
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("descriptions")
                            .setLabel("Alt Descriptions (Optional, one per line)")
                            .setStyle(TextInputStyle.Paragraph)
                            .setPlaceholder("First image description\nSecond image description")
                            .setRequired(false)
                    )
                );
                break;
            }

            case "color": {
                const currentHex =
                    draft.accentColor !== null
                        ? `#${draft.accentColor.toString(16).padStart(6, "0").toUpperCase()}`
                        : "";

                modal.setTitle("Set Container Accent Color").addComponents(
                    new ActionRowBuilder<TextInputBuilder>().addComponents(
                        new TextInputBuilder()
                            .setCustomId("hex")
                            .setLabel("Hex Color (Leave blank to clear)")
                            .setStyle(TextInputStyle.Short)
                            .setPlaceholder("#5865F2")
                            .setValue(currentHex)
                            .setMaxLength(7)
                            .setRequired(false)
                    )
                );
                break;
            }
        }

        await ctx.showModal(modal);
    },
});