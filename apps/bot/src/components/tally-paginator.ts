import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { buildTallyPaginator } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally",
    async execute(ctx, { params, deps: { prisma } }) {
        const [submissionId, action] = params?.split("/") ?? [];
        if (!submissionId || (action !== "previous" && action !== "next")) {
            return ctx.reply({
                content: "This Tally paginator control is invalid.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const submission = await prisma.tallySubmission.findUnique({
            where: { id: submissionId },
            include: { tallyFormRoute: true },
        });
        if (
            !submission ||
            submission.deliveryStatus !== "delivered" ||
            submission.discordMessageId !== ctx.message.id ||
            submission.tallyFormRoute.channelId !== ctx.channelId ||
            submission.tallyFormRoute.guildId !== ctx.guildId
        ) {
            return ctx.reply({
                content: "This Tally submission is no longer available.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const page = submission.currentPage + (action === "next" ? 1 : -1);
        const payload = buildTallyPaginator({
            ...submission,
            tallyFormId: submission.tallyFormRoute.tallyFormId,
            tallyFormName: submission.tallyFormRoute.tallyFormName ?? "Tally form response",
        }, page);
        await prisma.tallySubmission.update({
            where: { id: submission.id },
            data: { currentPage: payload.page },
        });

        return ctx.update({
            flags: payload.flags,
            components: payload.components,
            allowedMentions: payload.allowedMentions,
        });
    },
});
