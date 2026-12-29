import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentEmojiResolvable,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    SectionBuilder,
    SeparatorSpacingSize,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from "discord.js";
import type { Container } from "@prisma/client";
import type { ContainerBlock, ContainerButtonStyle } from "@gatekeeper/types"
import { getEmoji } from "#utils";

const sectionButtonStyles: Record<Exclude<ContainerButtonStyle, "link">, ButtonStyle> = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success: ButtonStyle.Success,
    danger: ButtonStyle.Danger,
};

/**
 * Builds the standalone ContainerBuilder from a Prisma Container record.
 * Used both by the live editor preview and when sending the final message.
 */
export function buildFinalContainer(
    draft: Pick<Container, "accentColor" | "blocks">,
    options: { includeDisclaimer?: boolean } = {}
): ContainerBuilder {
    const container = new ContainerBuilder();

    if (draft.accentColor !== null && draft.accentColor !== undefined) {
        container.setAccentColor(draft.accentColor);
    }

    const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];

    for (const block of blocks) {
        switch (block.type) {
            case "text": {
                container.addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(block.content)
                );
                break;
            }

            case "separator": {
                container.addSeparatorComponents((sep) =>
                    sep
                        .setDivider(block.divider)
                        .setSpacing(
                            block.spacing === "large"
                                ? SeparatorSpacingSize.Large
                                : SeparatorSpacingSize.Small
                        )
                );
                break;
            }

            case "section": {
                const section = new SectionBuilder();

                for (const text of block.texts.slice(0, 3)) {
                    section.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
                }

                if (block.accessory?.type === "thumbnail") {
                    const thumb = new ThumbnailBuilder().setURL(block.accessory.url);
                    if (block.accessory.description) {
                        thumb.setDescription(block.accessory.description);
                    }
                    if (block.accessory.spoiler) {
                        thumb.setSpoiler(true);
                    }
                    section.setThumbnailAccessory(thumb);
                } else if (block.accessory?.type === "button") {
                    const button = new ButtonBuilder()
                        .setLabel(block.accessory.label)
                        .setStyle(
                            block.accessory.style === "link"
                                ? ButtonStyle.Link
                                : sectionButtonStyles[block.accessory.style]
                        );
                    if (block.accessory.style === "link") {
                        button.setURL(block.accessory.url);
                    } else {
                        button.setCustomId(block.accessory.customId);
                    }
                    section.setButtonAccessory(button);
                }

                container.addSectionComponents(section);
                break;
            }

            case "gallery": {
                const gallery = new MediaGalleryBuilder();

                for (const item of block.items.slice(0, 10)) {
                    const galleryItem = new MediaGalleryItemBuilder().setURL(item.url);
                    if (item.description) {
                        galleryItem.setDescription(item.description);
                    }
                    if (item.spoiler) {
                        galleryItem.setSpoiler(true);
                    }
                    gallery.addItems(galleryItem);
                }

                container.addMediaGalleryComponents(gallery);
                break;
            }
        }
    }

    if (options.includeDisclaimer) {
        container
            .addSeparatorComponents((sep) =>
                sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
            )
            .addTextDisplayComponents((textDisplay) =>
                textDisplay.setContent(
                    "-# This message was sent by admin of this server, not by Gatekeeper bot."
                )
            );
    }

    return container;
}

/**
 * Helper to generate a clean, short preview label for the Manage Blocks dropdown.
 */
function summarizeBlock(block: ContainerBlock, index: number): { label: string; description: string } {
    const pos = `#${index + 1}`;
    switch (block.type) {
        case "text": {
            const preview = block.content.replace(/\s+/g, " ").trim().slice(0, 60);
            return {
                label: `${pos} • Text`,
                description: preview || "Empty text block",
            };
        }
        case "section": {
            const preview = (block.texts[0] ?? "").replace(/\s+/g, " ").trim().slice(0, 55);
            const acc = block.accessory ? ` (${block.accessory.type})` : "";
            return {
                label: `${pos} • Section${acc}`,
                description: preview || "Section block",
            };
        }
        case "gallery":
            return {
                label: `${pos} • Gallery`,
                description: `${block.items.length} image${block.items.length === 1 ? "" : "s"}`,
            };
        case "separator":
            return {
                label: `${pos} • Separator`,
                description: `${block.divider ? "Visible line" : "Invisible spacer"} • ${block.spacing}`,
            };
    }
}

/**
 * Builds the full interactive Components V2 editor payload for editReply / update.
 */
export async function buildEditorPayload(draft: Container) {
    const [textEmoji, separatorEmoji, galleryEmoji, sectionEmoji] = await Promise.all([
        getEmoji("text"),
        getEmoji("separator"),
        getEmoji("gallery"),
        getEmoji("section"),
    ]);

    const previewContainer = buildFinalContainer(draft, { includeDisclaimer: true });

    const addChoices: Array<{ emoji: ComponentEmojiResolvable; name: string; desc: string }> = [
        { emoji: textEmoji, name: "Text", desc: "Add a markdown text block" },
        { emoji: sectionEmoji, name: "Section", desc: "Add text paired with a thumbnail or link button" },
        { emoji: galleryEmoji, name: "Gallery", desc: "Add 1–10 images in a media gallery" },
        { emoji: separatorEmoji, name: "Separator", desc: "Add a divider line or vertical spacing" },
        { emoji: "🎨", name: "Color", desc: "Set or clear the container accent color" },
    ];

    const addMenu = new StringSelectMenuBuilder()
        .setCustomId(`eb/${draft.id}`)
        .setPlaceholder("➕ Add a component or set accent color...")
        .setMaxValues(1)
        .addOptions(
            addChoices.map(({ emoji, name, desc }) => ({
                label: name,
                value: name.toLowerCase(),
                description: desc,
                emoji,
            }))
        );

    const components: Array<ContainerBuilder | ActionRowBuilder<any>> = [
        previewContainer,
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(addMenu),
    ];

    // If blocks exist, add a second dropdown to edit, reorder, or delete any block (up to 25 options)
    const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
    if (blocks.length > 0) {
        const manageMenu = new StringSelectMenuBuilder()
            .setCustomId(`mb/${draft.id}`)
            .setPlaceholder("🛠️ Edit, reorder, or delete an existing block...")
            .setMaxValues(1)
            .addOptions(
                blocks.slice(0, 25).map((block, index) => {
                    const { label, description } = summarizeBlock(block, index);
                    return {
                        label,
                        value: block.id,
                        description,
                    };
                })
            );

        components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(manageMenu));
    }

    const actionButtons = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`fb/${draft.id}/send`)
            .setLabel(draft.messageId ? "Update Message" : "Send")
            .setEmoji(draft.messageId ? "🔄" : "✅")
            .setStyle(ButtonStyle.Success)
            .setDisabled(blocks.length === 0), // Prevents sending an empty container!
        new ButtonBuilder()
            .setCustomId(`fb/${draft.id}/save`)
            .setLabel(draft.isSaved ? "Saved" : "Save")
            .setEmoji("📩")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`fb/${draft.id}/cancel`)
            .setLabel("Cancel")
            .setEmoji("❌")
            .setStyle(ButtonStyle.Danger)
    );

    if (draft.isSaved || draft.messageId) {
        actionButtons.addComponents(
            new ButtonBuilder()
                .setCustomId(`fb/${draft.id}/delete`)
                .setLabel("Delete Container")
                .setEmoji("🗑️")
                .setStyle(ButtonStyle.Danger)
        );
    }

    components.push(actionButtons);

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components,
    };
}