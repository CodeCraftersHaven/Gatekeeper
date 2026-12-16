import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { randomUUID } from "node:crypto";
import type { ContainerBlock } from "@gatekeeper/types";
import { buildEditorPayload } from "#utils";

function isValidHttpUrl(value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

export default commandModule({
    type: CommandType.Modal,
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

                if (!isValidHttpUrl(accessoryUrl)) {
                    return ctx.reply({
                        content: "❌ Please enter a valid `http://` or `https://` URL for the section accessory.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                upsertBlock(
                    blocks,
                    {
                        id: randomUUID().slice(0, 8),
                        type: "section",
                        texts,
                        accessory: buttonLabel
                            ? {
                                  type: "button",
                                  style: "link",
                                  label: buttonLabel,
                                  url: accessoryUrl,
                              }
                            : {
                                  type: "thumbnail",
                                  url: accessoryUrl,
                                  ...(altText ? { description: altText } : {}),
                              },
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

        // Acknowledge the modal by updating the original builder message!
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