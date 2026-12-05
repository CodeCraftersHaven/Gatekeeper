import { IntegrationContextType, publishConfig } from "#plugins";
import { capitalise, DailyType, getTaskName } from "#utils";
import { CommandType, commandModule } from "@sern/handler";
import { ApplicationCommandOptionType, ButtonStyle, ChannelType, Colors, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize } from "discord.js";

export default commandModule({
    type: CommandType.Slash,
    name: "dailies",
    description: "Manage daily tasks",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
            defaultMemberPermissions: PermissionFlagsBits.ManageMessages
        })
    ],
    options: [
        {
            name: "setup",
            type: ApplicationCommandOptionType.Subcommand,
            description: "Setup daily tasks",
            options: [
                {
                    name: "setup-task",
                    description: "The task to manage",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    choices: [
                        { name: "Affirmation", value: "AFFIRMATION" },
                        { name: "Fact of the Day", value: "FOTD" },
                        { name: "Joke of the Day", value: "JOTD" },
                        { name: "Quote of the Day", value: "QOTD" },
                        { name: "Meme of the Day", value: "MEME" }
                    ]
                },
                {
                    name: "channel",
                    description: "The channel to post them in",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: [ChannelType.GuildText],
                    required: true
                },
                {
                    name: "role",
                    description: "The role to ping when the daily task is posted",
                    type: ApplicationCommandOptionType.Role,
                    required: true
                }
            ]
        },
        {
            name: "edit",
            type: ApplicationCommandOptionType.Subcommand,
            description: "Edit daily tasks",
            options: [
                {
                    name: "edit-task",
                    description: "The task to edit",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    autocomplete: true,
                    command: {
                        onEvent: [],
                        async execute(ctx, { deps }) {
                            const { prisma } = deps;
                            const { dailies } = prisma;
                            const guildDailies = await dailies.findUnique({
                                where: { guildId: ctx.guildId! }, select: { dailies: true }
                            });

                            if (!guildDailies) await ctx.respond([{ name: "No daily tasks found", value: "NO_DAILY_TASKS" }])
                            else await ctx.respond(guildDailies.dailies.map(daily => ({ name: getTaskName(daily.type), value: daily.id })));
                        },
                    }
                },
                {
                    name: "e-channel",
                    description: "The channel to post them in",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: [ChannelType.GuildText],
                    required: false
                },
                {
                    name: "e-role",
                    description: "The role to ping when the daily task is posted",
                    type: ApplicationCommandOptionType.Role,
                    required: false
                },
                {
                    name: "pause",
                    description: "Pause the daily task",
                    type: ApplicationCommandOptionType.Boolean,
                    required: false
                }
            ]
        },
        {
            name: "remove",
            type: ApplicationCommandOptionType.Subcommand,
            description: "Remove daily tasks",
            options: [
                {
                    name: "remove-task",
                    description: "The task to remove",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    autocomplete: true,
                    command: {
                        onEvent: [],
                        async execute(ctx, { deps }) {
                            const { prisma } = deps;
                            const { dailies } = prisma;
                            const guildDailies = await dailies.findUnique({
                                where: { guildId: ctx.guildId! }, select: { dailies: true }
                            });

                            if (!guildDailies) await ctx.respond([{ name: "No daily tasks found", value: "NO_DAILY_TASKS" }])
                            else await ctx.respond(guildDailies.dailies.map(daily => ({ name: getTaskName(daily.type), value: daily.id })));
                        },
                    }
                }
            ]
        },
    ],
    async execute(ctx, { deps }) {
        const { options } = ctx.interaction;
        const { prisma } = deps;
        const { dailies, daily, ignoredDailyTypes } = prisma;
        if (!ctx.guildId) return;

        const containerData = (container: ContainerBuilder, data: ContainerData) =>
            container
                .setAccentColor(data.status === "not-found" ? Colors.Red : Colors.Green)
                .addTextDisplayComponents(text =>
                    text.setContent(data.status === "not-found" ? `Failed to find tasks. No action taken.` : `Successfully ${capitalise(data.status)} Task: **${data.taskName}**`)
                )
        let container: ContainerBuilder = new ContainerBuilder();
        const subcommand = options.getSubcommand(true);
        switch (subcommand) {
            case "setup":
                const setup = options.getString("setup-task", true) as DailyType;
                const taskName = getTaskName(setup);
                const channel = options.getChannel("channel", true);
                const role = options.getRole("role", true);
                const ignored = await ignoredDailyTypes.findFirst({ where: { type: setup } });

                if (ignored) {
                    return await ctx.reply({ content: `The Task '${taskName}' cannot be added at this time.` });
                }

                const guildDailies = await dailies.upsert({
                    where: { guildId: ctx.guildId },
                    create: { guildId: ctx.guildId },
                    update: {},
                    include: { dailies: true }
                });
                if (guildDailies.dailies.some(daily => daily.type === setup)) {
                    container = containerData(container, { status: "not-found", taskName });
                    break;
                }

                const created = await daily.create({
                    data: {
                        type: setup,
                        channelId: channel.id,
                        roleId: role.id,
                        dailiesGuildId: guildDailies.guildId,
                        enabled: true
                    }
                });
                container = containerData(container, { status: "created", taskName })
                    .addSeparatorComponents(sep => sep.setDivider(true).setSpacing(SeparatorSpacingSize.Large))
                for (const [key, value] of Object.entries(created)) {
                    let content: string | null = null;
                    switch (key) {
                        case 'channelId':
                            content = `This task will be posted in channel: <#${value}>`;
                            break;
                        case 'roleId':
                            content = `I will ping role: <@&${value}>`;
                            break;
                        case 'enabled':
                            content = `**Enabled:** ${value}`;
                            break;
                    }
                    if (content) {
                        container.addTextDisplayComponents(text => text.setContent(content))
                            .addSeparatorComponents(sep => sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
                    }
                }
                container.addSectionComponents(sect => sect
                    .addTextDisplayComponents(text => text
                        .setContent("Click this button to send a message in the configured channel stating what the channel is being used for.")
                    )
                    .setButtonAccessory(but => but
                        .setCustomId(`send-message/created/${created.type}/${created.channelId}/${ctx.userId}`)
                        .setLabel("Send Message")
                        .setStyle(ButtonStyle.Success)
                    )
                )
                break;
            case "edit":
                const editTask = options.getString("edit-task", true);
                if (["NO_DAILY_TASKS", undefined].includes(editTask)) {
                    container = containerData(container, { status: "not-found", taskName: editTask });
                    break;
                }
                const _found = await daily.findUnique({
                    where: { id: editTask }
                });
                if (!_found) {
                    container = containerData(container, { status: "not-found", taskName: editTask });
                    break;
                }
                const newChannel = options.getChannel("e-channel");
                const newRole = options.getRole("e-role");
                const pause = options.getBoolean("pause");

                let updateData: Partial<{ channelId: string; roleId: string; enabled: boolean }> = {};

                if (newChannel) updateData.channelId = newChannel.id;
                if (newRole) updateData.roleId = newRole.id;
                if (pause !== null) updateData.enabled = !pause;

                const updatedDaily = await daily.update({
                    where: { id: editTask },
                    data: updateData
                });
                container = containerData(container, { status: "edited", taskName: getTaskName(updatedDaily.type) })
                for (const [key, value] of Object.entries(updateData)) {
                    const changeStatus = updatedDaily[key] !== _found[key];
                    container.addSeparatorComponents(sep => sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
                    switch (key) {
                        case "channelId":
                            container.addTextDisplayComponents(text => text.setContent(`I have updated the channel to: <#${updatedDaily.channelId}>`));
                            break;
                        case "roleId":
                            container.addTextDisplayComponents(text => text.setContent(`I have updated the role to: <@&${updatedDaily.roleId}>`));
                            break;
                        case "enabled":
                            container.addTextDisplayComponents(text => text.setContent(`I have updated the status to: **${updatedDaily.enabled ? "enabled" : "disabled"}**`));
                            break;
                    }
                }
                container.addSeparatorComponents(sep => sep.setDivider(true).setSpacing(SeparatorSpacingSize.Large))
                    .addSectionComponents(section => section
                        .addTextDisplayComponents(text => text.setContent(`Would you like to send a notification for this update?`))
                        .setButtonAccessory(button => button.setCustomId(`send-message/edited/${updatedDaily.type}/${updatedDaily.channelId}/${ctx.userId}`).setLabel("Send Message").setStyle(ButtonStyle.Success))
                    );
                break;
            case "remove":
                const removeTask = options.getString("remove-task", true);
                if (removeTask !== "NO_DAILY_TASKS") {
                    const _found = await daily.findUnique({
                        where: { id: removeTask }
                    });
                    container = containerData(container, { status: "deleted", taskName: getTaskName(_found!.type) });
                    await daily.delete({
                        where: { id: removeTask }
                    });
                    break;
                } else {
                    container = containerData(container, { status: "not-found", taskName: "NO_DAILY_TASKS" })
                    break;
                }
        }
        await ctx.reply({
            components: [container],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        });
    }
});

interface ContainerData {
    status: 'created' | 'edited' | 'deleted' | 'not-found';
    taskName: string;
}