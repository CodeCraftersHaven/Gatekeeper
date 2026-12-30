import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";

export default commandModule({
    type: CommandType.Button,
    name: "tally-pro",
    async execute(ctx, { params, deps: { prisma } }) {
        const [kind, id, answer] = params?.split("/") ?? [];
        const enabled = answer === "yes";
        const invalid = () => ctx.reply({ content: "You can't change this setting.", flags: MessageFlags.Ephemeral });
        if (!id || (answer !== "yes" && answer !== "no")) return invalid();

        if (kind === "key") {
            const updated = await prisma.tallyCredential.updateMany({
                where: { id, ownerId: ctx.user.id },
                data: { proEnabled: enabled },
            });
            if (!updated.count) return invalid();
            return ctx.update({
                content: enabled
                    ? "Pro features are on for this key. Choose them per form with `/tally set-form` or `/tally pro`."
                    : "Pro features are off for this key. You can change that with `/tally-key pro`.",
                components: [],
            });
        }

        if (kind !== "form") return invalid();
        const route = await prisma.tallyFormRoute.findUnique({
            where: { id },
            include: { credential: { select: { ownerId: true } } },
        });
        const allowed = route && route.guildId === ctx.guildId && (route.credential
            ? route.credential.ownerId === ctx.user.id
            : ctx.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
        if (!allowed) return invalid();

        await prisma.tallyFormRoute.update({
            where: { id },
            data: { proEnabled: enabled, partialsSince: enabled ? new Date() : null },
        });
        return ctx.update({
            content: enabled ? "Pro features are on for this form." : "Pro features are off for this form.",
            components: [],
        });
    },
});
