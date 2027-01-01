import { commandModule, CommandType } from "@sern/handler";
import {
    ApplicationCommandOptionType,
    AutocompleteInteraction,
    ChannelType,
    MessageFlags,
    PermissionFlagsBits,
} from "discord.js";
import {
    findOwnTallyKey,
    getSavedTallyApiKey,
    listInheritingTallyRoutes,
    migrateLegacyTallyKey,
    registerTallyForm,
    removeTallyForm,
    searchTallyForms,
    setTallyDefaultChannel,
    setTallyFormPro,
    tallyCredentialChoices,
} from "@gatekeeper/tally-api";
import {
    buildOneTimeFormSetupModal,
    publishTallySetupPanel,
    tallyChannelCheck,
    tallyFormProPrompt,
} from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

const textChannelTypes: (ChannelType.GuildText | ChannelType.GuildAnnouncement)[] = [
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
];

const formRemoveOption = {
    name: "form_id",
    description: "Select a form tracked in this server",
    type: ApplicationCommandOptionType.String,
    required: true,
    autocomplete: true,
    command: {
        onEvent: [],
        async execute(ctx: AutocompleteInteraction) {
            if (!ctx.guildId) return ctx.respond([]);
            return ctx.respond(await searchTallyForms(ctx.guildId, ctx.options.getFocused()));
        },
    },
} as const;

export default commandModule({
    type: CommandType.Slash,
    name: "tally",
    description: "Configure Tally form submission destinations.",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
            defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
        }),
    ],
    options: [
        {
            name: "set-default",
            description: "Set the default destination for forms without a channel override.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "channel",
                    description: "Default submission channel",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: textChannelTypes,
                    required: true,
                },
            ],
        },
        {
            name: "clear-default",
            description: "Remove the server-wide default destination.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "set-form",
            description: "Register a Tally form and optionally override its destination.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "form_id",
                    description: "The form ID from Tally",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    min_length: 1,
                    max_length: 200,
                },
                {
                    name: "channel",
                    description: "Override channel (omit to use the server default)",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: textChannelTypes,
                    required: false,
                },
                {
                    name: "key",
                    description: "Your saved key (omit to enter a one-time key)",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    autocomplete: true,
                    command: {
                        onEvent: [],
                        async execute(ctx) {
                            return ctx.respond(await tallyCredentialChoices(ctx.user.id, ctx.options.getFocused()));
                        },
                    },
                },
            ],
        },
        {
            name: "pro",
            description: "Turn Pro features on or off for a form using your saved key.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                formRemoveOption,
                {
                    name: "enabled",
                    description: "Use Pro features for this form",
                    type: ApplicationCommandOptionType.Boolean,
                    required: true,
                },
            ],
        },
        {
            name: "remove-form",
            description: "Stop tracking a Tally form in this server.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [formRemoveOption],
        },
        {
            name: "form",
            description: "Manage tracked Tally forms.",
            type: ApplicationCommandOptionType.SubcommandGroup,
            options: [{
                name: "remove",
                description: "Stop tracking a form in this server.",
                type: ApplicationCommandOptionType.Subcommand,
                options: [formRemoveOption],
            }],
        },
    ],
    async execute(ctx) {
        if (!ctx.guild) {
            return ctx.reply({
                content: "This command can only be used inside a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const guild = ctx.guild;
        const guildId = guild.id;
        const subcommand = ctx.options.getSubcommand();

        const validateChannel = async (channel: NonNullable<ReturnType<typeof ctx.options.getChannel>>) => {
            if (
                (channel.type !== ChannelType.GuildText &&
                    channel.type !== ChannelType.GuildAnnouncement) ||
                !("send" in channel) ||
                !("permissionsFor" in channel) ||
                channel.guildId !== guildId
            ) {
                return false;
            }

            const botMember = await guild.members.fetchMe();
            return Boolean(
                channel.permissionsFor(botMember)?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                ]),
            );
        };

        if (subcommand === "set-default") {
            const channel = ctx.options.getChannel("channel", true);
            if (!(await validateChannel(channel))) {
                return ctx.reply({
                    content: "Choose a text channel in this server where I can view and send messages.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            await setTallyDefaultChannel(guildId, channel.id);

            try {
                for (const routeId of await listInheritingTallyRoutes(guildId)) {
                    await publishTallySetupPanel(ctx.client, routeId, channel.id);
                }
            } catch {
                return ctx.reply({
                    content: `The default channel was saved as <#${channel.id}>, but I couldn't refresh every form's setup panel. Check my channel permissions and run \`/tally set-default\` again.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return ctx.reply({
                content: `Tally forms without a channel override will post in <#${channel.id}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "clear-default") {
            const inheritingForms = (await listInheritingTallyRoutes(guildId)).length;
            if (inheritingForms > 0) {
                return ctx.reply({
                    content: `Cannot clear the default while ${inheritingForms} tracked form(s) inherit it. Set a channel override for those forms or remove them first.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            await setTallyDefaultChannel(guildId, null);

            return ctx.reply({
                content: "The server-wide Tally destination has been cleared.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "set-form") {
            const formId = ctx.options.getString("form_id", true).trim();
            if (!formId) {
                return ctx.reply({
                    content: "Enter a valid Tally form ID.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const channel = ctx.options.getChannel("channel");
            if (channel && !(await validateChannel(channel))) {
                return ctx.reply({
                    content: "Choose a text channel in this server where I can view and send messages.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const credentialId = ctx.options.getString("key");
            let apiKey: string | null = null;
            try {
                if (credentialId) {
                    await migrateLegacyTallyKey(ctx.user.id);
                    const credential = await findOwnTallyKey(ctx.user.id, credentialId);
                    if (!credential) {
                        return ctx.reply({ content: "That key is not saved in your profile.", flags: MessageFlags.Ephemeral });
                    }
                    apiKey = await getSavedTallyApiKey(credential.id);
                    if (!apiKey) throw new Error("The selected saved key no longer exists.");
                }
            } catch (error) {
                const reason = error instanceof Error ? error.message : "Unknown credential error";
                return ctx.reply({
                    content: `I couldn't use your saved Tally key: ${reason} Replace it with \`/tally-key save\` or remove it with \`/tally-key remove\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!apiKey) {
                return ctx.interaction.showModal(buildOneTimeFormSetupModal(ctx.user.id, {
                    guildId,
                    formId,
                    channelId: channel?.id ?? null,
                }));
            }

            await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
            let registration: Awaited<ReturnType<typeof registerTallyForm>>;
            try {
                registration = await registerTallyForm({
                    guildId,
                    formId,
                    apiKey,
                    channelId: channel?.id ?? null,
                    credentialUserId: ctx.user.id,
                    credentialId,
                }, tallyChannelCheck(guild));
            } catch (error) {
                const message = error instanceof Error ? error.message : "Unknown Tally error";
                return ctx.interaction.editReply(`I couldn't verify or register that form: ${message}`);
            }
            const { route, destinationChannelId } = registration;

            try {
                await publishTallySetupPanel(ctx.client, route.id, destinationChannelId);
            } catch {
                return ctx.interaction.editReply(
                    `Form \`${formId}\` was registered, but I couldn't post its refresh panel. Check my channel permissions and run \`/tally set-form\` again.`,
                );
            }

            const destination = channel
                ? `Form \`${formId}\` will post submissions in <#${channel.id}>.`
                : `Form \`${formId}\` is registered and will use the server default channel.`;
            const prompt = await tallyFormProPrompt(apiKey, route);
            return ctx.interaction.editReply({
                content: `${destination} ${registration.webhookNote} Your saved API key was used; it remains encrypted in your profile and cannot be viewed here.${prompt ? `\n\n${prompt.text}` : ""}`,
                components: prompt?.components ?? [],
            });
        }

        if (subcommand === "pro") {
            const formId = ctx.options.getString("form_id", true).trim();
            const enabled = ctx.options.getBoolean("enabled", true);
            const content = {
                untracked: `Form \`${formId}\` is not tracked in this server.`,
                "not-owner": "Only the owner of the form's saved key can change this. For a one-time-key form, run `/tally set-form` again.",
                "key-off": "Turn on Pro features for that key first with `/tally-key pro`.",
                updated: enabled
                    ? `Pro features are on for \`${formId}\`. Unfinished responses need **Partial submissions** enabled in the form's Tally settings.`
                    : `Pro features are off for \`${formId}\`.`,
            }[await setTallyFormPro(guildId, formId, ctx.user.id, enabled)];
            return ctx.reply({ content, flags: MessageFlags.Ephemeral });
        }

        if (subcommand === "remove-form" || (ctx.options.getSubcommandGroup(false) === "form" && subcommand === "remove")) {
            const formId = ctx.options.getString("form_id", true).trim();
            await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const { removed, webhookLeft } = await removeTallyForm(guildId, formId, ctx.user.id);
            if (!removed) {
                return ctx.interaction.editReply(`Form \`${formId}\` was not tracked in this server.`);
            }
            return ctx.interaction.editReply(
                `Form \`${formId}\` is no longer tracked in this server.${
                    webhookLeft
                        ? " Its webhook may still exist in Tally (form → Integrations → Webhooks). Delete it there; anything it sends is ignored."
                        : ""
                }`,
            );
        }

        return ctx.reply({
            content: "Unknown Tally command.",
            flags: MessageFlags.Ephemeral,
        });
    },
});
