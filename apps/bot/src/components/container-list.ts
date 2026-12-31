import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { buildEditorPayload } from "#utils";

export default commandModule({
    type: CommandType.StringSelect,
    name: "cl",
    async execute(ctx, { params, deps: { "@sern/client": client, prisma } }) {
        const guildId = params!;
        const containerId = ctx.values[0]!;

        const targetGuild = await client.guilds.fetch(guildId).catch(() => null);
        const member = targetGuild
            ? await targetGuild.members.fetch(ctx.user.id).catch(() => null)
            : null;

        if (!member?.permissions.has(PermissionFlagsBits.Administrator)) {
            return ctx.reply({
                content: "❌ You need Administrator permissions in this server to edit containers.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const container = await prisma.container.findUnique({ where: { id: containerId } });
        if (!container || container.guildId !== guildId) {
            return ctx.reply({
                content: "❌ That container could not be found.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await ctx.deferUpdate();

        const activeDraft =
            container.authorId === ctx.user.id
                ? container
                : await prisma.container.update({
                      where: { id: container.id },
                      data: { authorId: ctx.user.id },
                  });

        return ctx.editReply(await buildEditorPayload(activeDraft));
    },
});