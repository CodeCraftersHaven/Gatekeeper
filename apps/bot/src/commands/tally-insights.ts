import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, AutocompleteInteraction, MessageFlags, PermissionFlagsBits } from "discord.js";
import {
    describeTallyError,
    getTallyInsightsAccess,
    getTallyReport,
    searchTallyForms,
    TALLY_PERIODS,
} from "@gatekeeper/tally-api";
import { buildTallyReport } from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

const formOption = {
    name: "form_id",
    description: "A tracked form with Pro features on",
    type: ApplicationCommandOptionType.String,
    required: true,
    autocomplete: true,
    command: {
        onEvent: [],
        async execute(ctx: AutocompleteInteraction) {
            if (!ctx.guildId) return ctx.respond([]);
            return ctx.respond(await searchTallyForms(ctx.guildId, ctx.options.getFocused(), { proOnly: true }));
        },
    },
} as const;

const periodOption = {
    name: "period",
    description: "Time range (default 30d)",
    type: ApplicationCommandOptionType.String,
    required: false,
    choices: TALLY_PERIODS.map((period) => ({ name: period, value: period })),
} as const;

export default commandModule({
    type: CommandType.Slash,
    name: "tally-insights",
    description: "Tally Pro insights for tracked forms.",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
        }),
    ],
    options: [
        {
            name: "dropoff",
            description: "See where respondents stop, question by question.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [formOption, periodOption],
        },
        {
            name: "analytics",
            description: "Visits, completions and visitor breakdowns.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [formOption, periodOption],
        },
    ],
    async execute(ctx) {
        const guild = ctx.guild;
        if (!guild) {
            return ctx.reply({ content: "This command can only be used inside a server.", flags: MessageFlags.Ephemeral });
        }
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const formId = ctx.options.getString("form_id", true);
        const period = TALLY_PERIODS.find((value) => value === ctx.options.getString("period")) ?? "30d";
        try {
            const access = await getTallyInsightsAccess(
                { guildId: guild.id, formId, userId: ctx.user.id },
                async (channelId) => {
                    const channel = await guild.channels.fetch(channelId).catch(() => null);
                    const member = await guild.members.fetch(ctx.user.id);
                    return Boolean(channel?.permissionsFor(member).has(PermissionFlagsBits.ViewChannel));
                },
            );
            if ("error" in access) return ctx.interaction.editReply(access.error);

            const kind = ctx.options.getSubcommand() === "dropoff" ? "dropoff" : "analytics";
            return ctx.interaction.editReply(buildTallyReport(await getTallyReport(kind, access, formId, period)));
        } catch (error) {
            return ctx.interaction.editReply(describeTallyError(error));
        }
    },
});
