import { commandModule, CommandType } from "@sern/handler";
import {
    ContainerBuilder,
    MessageFlags,
    PermissionFlagsBits,
    TextDisplayBuilder,
} from "discord.js";
import type { ContainerBlock } from "@gatekeeper/types";
import { buildEditorPayload, buildFinalContainer } from "#utils";

function statusContainer(message: string, color: number): ContainerBuilder {
    return new ContainerBuilder()
        .setAccentColor(color)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(message));
}

export default commandModule({
    type: CommandType.Button,
    name: "fb",
    async execute(ctx, { params, deps: { "@sern/client": client, prisma } }) {
        const [draftId, action] = params!.split("/");

        const draft = await prisma.container.findUnique({ where: { id: draftId } });
        if (!draft) {
            return ctx.reply({
                content: "❌ This container draft no longer exists.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (draft.authorId !== ctx.user.id) {
            return ctx.reply({
                content: "❌ Only the creator of this container can perform this action.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await ctx.deferUpdate();

        if (action === "cancel") {
            if (!draft.isSaved) {
                await prisma.container.delete({ where: { id: draft.id } }).catch(() => null);
            }

            return ctx.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [statusContainer("❌ Container creation cancelled.", 0xed4245)],
            });
        }

        if (action === "delete") {
            if (draft.messageId) {
                if (!draft.channelId) {
                    return ctx.followUp({
                        content: "❌ This container has a message ID but no channel ID, so its posted message cannot be removed.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const channel = await client.channels.fetch(draft.channelId).catch(() => null);
                if (!channel || !channel.isTextBased() || !("messages" in channel)) {
                    return ctx.followUp({
                        content: `❌ Could not access the channel <#${draft.channelId}> to remove this container's message.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                try {
                    await channel.messages.delete(draft.messageId);
                } catch (error) {
                    const isUnknownMessage =
                        typeof error === "object" &&
                        error !== null &&
                        "code" in error &&
                        error.code === 10008;
                    if (!isUnknownMessage) {
                        return ctx.followUp({
                            content: `❌ Could not delete the container message in <#${draft.channelId}>. The database entry was kept.`,
                            flags: MessageFlags.Ephemeral,
                        });
                    }
                }
            }

            await prisma.container.delete({ where: { id: draft.id } });

            return ctx.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [statusContainer(`✅ Container **${draft.name}** and its database entry were deleted.`, 0x57f287)],
            });
        }

        if (action === "save") {
            const updated = await prisma.container.update({
                where: { id: draft.id },
                data: { isSaved: true },
            });

            await ctx.followUp({
                content: `📩 Saved container **${updated.name}** (\`${updated.id}\`).`,
                flags: MessageFlags.Ephemeral,
            });

            return ctx.editReply(await buildEditorPayload(updated));
        }

        if (action === "send") {
            const blocks = (Array.isArray(draft.blocks) ? draft.blocks : []) as unknown as ContainerBlock[];
            if (blocks.length === 0) {
                return ctx.followUp({
                    content: "❌ Add at least one component before sending.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!draft.channelId) {
                return ctx.followUp({
                    content: "❌ No target channel ID was set for this container.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const channel = await client.channels.fetch(draft.channelId).catch(() => null);
            if (!channel || !channel.isTextBased() || !("send" in channel)) {
                return ctx.followUp({
                    content: `❌ Could not find a valid text channel for ID \`${draft.channelId}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if ("guild" in channel && channel.guild) {
                const me = await channel.guild.members.fetchMe().catch(() => null);
                const perms = me ? channel.permissionsFor(me) : null;
                if (
                    !perms?.has(PermissionFlagsBits.ViewChannel) ||
                    !perms?.has(PermissionFlagsBits.SendMessages)
                ) {
                    return ctx.followUp({
                        content: `❌ I lack **View Channel** or **Send Messages** permissions in <#${channel.id}>.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            }

            const finalContainer = buildFinalContainer(draft, { includeDisclaimer: true });

            let targetMessageId = draft.messageId;
            let wasEdited = false;

            try {
                if (draft.messageId) {
                    const existingMsg = await channel.messages.fetch(draft.messageId).catch(() => null);
                    if (existingMsg) {
                        await existingMsg.edit({
                            flags: MessageFlags.IsComponentsV2,
                            components: [finalContainer],
                        });
                        wasEdited = true;
                    }
                }

                // Send a new message if this is the first send OR if the previous message was deleted
                if (!wasEdited) {
                    const sentMsg = await channel.send({
                        flags: MessageFlags.IsComponentsV2,
                        components: [finalContainer],
                    });
                    targetMessageId = sentMsg.id;
                }
            } catch (err) {
                return ctx.followUp({
                    content: `❌ Failed to ${draft.messageId ? "update" : "send"} container in <#${channel.id}>. Check image URLs and component limits.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            await prisma.container.update({
                where: { id: draft.id },
                data: {
                    messageId: targetMessageId,
                    channelId: channel.id,
                },
            });

            return ctx.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [
                    statusContainer(
                        wasEdited
                            ? `✅ Container **${draft.name}** was updated in <#${channel.id}>!`
                            : `✅ Container **${draft.name}** was sent to <#${channel.id}>!`,
                        0x57f287
                    ),
                ],
            });
        }
    },
});