import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { randomUUID } from "node:crypto";
import type { ContainerBlock, ContainerButtonStyle } from "@gatekeeper/types";
import { buildEditorPayload } from "#utils";

const containerButtonStyles: readonly ContainerButtonStyle[] = [
    "primary",
    "secondary",
    "success",
    "danger",
    "link",
];

function isValidHttpUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

function isContainerButtonStyle(value: string): value is ContainerButtonStyle {
    return containerButtonStyles.includes(value as ContainerButtonStyle);
}

export default commandModule({
    type: CommandType.Modal,
    name: "em",
    async execute(ctx, { params, deps: { prisma } }) {
        const [draftId, type, editBlockId] = params!.split("/");

        const draft = await prisma.container.findUnique({ where: { id: draftId } });
        if (!draft || draft.authorId !== ctx.user.id) {
            return ctx.reply({
                content: "❌ Could not find an active draft for you to edit.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
        let accentColor = draft.accentColor;

        switch (type) {
            case "text": {
                const content = ctx.fields.getTextInputValue("content").trim();
                upsertBlock(blocks, { id: randomUUID().slice(0, 8), type: "text", content }, editBlockId);
                break;
            }

            case "section": {
                const rawTexts = ctx.fields.getTextInputValue("texts");
                const texts = rawTexts
                    .split("||")
                    .map((t) => t.trim())
                    .filter(Boolean)
                    .slice(0, 3);

                const accessoryUrl = ctx.fields.getTextInputValue("accessoryUrl").trim();
                const buttonLabel = ctx.fields.getTextInputValue("buttonLabel").trim();
                const altText = ctx.fields.getTextInputValue("altText").trim();
                const buttonStyleValue = ctx.fields.getTextInputValue("buttonStyle").trim().toLowerCase() || "link";
                let accessory: Extract<ContainerBlock, { type: "section" }>["accessory"];

                if (!buttonLabel) {
                    if (!isValidHttpUrl(accessoryUrl)) {
                        return ctx.reply({
                            content: "❌ Please enter a valid `http://` or `https://` URL for the thumbnail.",
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    accessory = {
                        type: "thumbnail",
                        url: accessoryUrl,
                        ...(altText ? { description: altText } : {}),
                    };
                } else if (!isContainerButtonStyle(buttonStyleValue)) {
                    return ctx.reply({
                        content: "❌ Choose one of these button styles: primary, secondary, success, danger, or link.",
                        flags: MessageFlags.Ephemeral,
                    });
                } else if (buttonStyleValue === "link") {
                    if (!isValidHttpUrl(accessoryUrl)) {
                        return ctx.reply({
                            content: "❌ Enter a valid `http://` or `https://` URL for a link button.",
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    accessory = {
                        type: "button",
                        style: buttonStyleValue,
                        label: buttonLabel,
                        url: accessoryUrl,
                    };
                } else {
                    if (!accessoryUrl || accessoryUrl.length > 100) {
                        return ctx.reply({
                            content: "❌ Enter a custom ID between 1 and 100 characters for this button.",
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                    accessory = {
                        type: "button",
                        style: buttonStyleValue,
                        label: buttonLabel,
                        customId: accessoryUrl,
                    };
                }

                upsertBlock(
                    blocks,
                    {
                        id: randomUUID().slice(0, 8),
                        type: "section",
                        texts,
                        accessory,
                    },
                    editBlockId
                );
                break;
            }

            case "gallery": {
                const urls = ctx.fields
                    .getTextInputValue("urls")
                    .split(/\r?\n/)
                    .map((u) => u.trim())
                    .filter(Boolean)
                    .slice(0, 10);

                if (urls.length === 0 || !urls.every(isValidHttpUrl)) {
                    return ctx.reply({
                        content: "❌ Every gallery line must be a valid `http://` or `https://` image URL.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const descriptions = ctx.fields
                    .getTextInputValue("descriptions")
                    .split(/\r?\n/)
                    .map((d) => d.trim());

                upsertBlock(
                    blocks,
                    {
                        id: randomUUID().slice(0, 8),
                        type: "gallery",
                        items: urls.map((url, idx) => ({
                            url,
                            ...(descriptions[idx] ? { description: descriptions[idx] } : {}),
                        })),
                    },
                    editBlockId
                );
                break;
            }

            case "color": {
                const rawHex = ctx.fields.getTextInputValue("hex").trim().replace(/^#/, "");
                if (!rawHex) {
                    accentColor = null;
                } else if (/^[0-9a-fA-F]{6}$/.test(rawHex)) {
                    accentColor = parseInt(rawHex, 16);
                } else {
                    return ctx.reply({
                        content: "❌ Invalid hex color. Use a 6-digit hex code like `#5865F2` (or leave blank to clear).",
                        flags: MessageFlags.Ephemeral,
                    });
                }
                break;
            }
        }

        if (ctx.isFromMessage()) {
            await ctx.deferUpdate();
        }

        function upsertBlock(blocks: ContainerBlock[], newBlock: ContainerBlock, editBlockId?: string) {
            if (editBlockId) {
                const idx = blocks.findIndex((b) => b.id === editBlockId);
                if (idx !== -1) {
                    blocks[idx] = { ...newBlock, id: editBlockId };
                    return;
                }
            }
            blocks.push(newBlock);
        }

        const updated = await prisma.container.update({
            where: { id: draft.id },
            data: {
                blocks: blocks as any,
                accentColor,
            },
        });

        if (ctx.isFromMessage()) {
            return ctx.editReply(await buildEditorPayload(updated));
        }
    },
});