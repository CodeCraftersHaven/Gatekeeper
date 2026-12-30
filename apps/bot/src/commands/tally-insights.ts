import { commandModule, CommandType } from "@sern/handler";
import {
    ApplicationCommandOptionType,
    ContainerBuilder,
    MessageFlags,
    TextDisplayBuilder,
} from "discord.js";
import {
    TALLY_PERIODS,
    createTallyClient,
    describeTallyError,
    formatTallyAnalytics,
    formatTallyDropOff,
    getTallyInsightsAccess,
} from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

const formOption = {
    name: "form_id",
    description: "A tracked form with Pro features on",
    type: ApplicationCommandOptionType.String,
    required: true,
    autocomplete: true,
    command: {
        onEvent: [],
        async execute(ctx, { deps: { prisma } }) {
            if (!ctx.guildId) return ctx.respond([]);
            const search = ctx.options.getFocused();
            const routes = await prisma.tallyFormRoute.findMany({
                where: {
                    guildId: ctx.guildId,
                    proEnabled: true,
                    credentialId: { not: null },
                    OR: [
                        { tallyFormId: { contains: search, mode: "insensitive" } },
                        { tallyFormName: { contains: search, mode: "insensitive" } },
                    ],
                },
                orderBy: { tallyFormId: "asc" },
                take: 25,
            });
            return ctx.respond(routes.map((route) => ({
                name: `${route.tallyFormName || "Tally form"} (${route.tallyFormId})`.slice(0, 100),
                value: route.tallyFormId,
            })));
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
    async execute(ctx, { deps: { prisma } }) {
        if (!ctx.guild) {
            return ctx.reply({ content: "This command can only be used inside a server.", flags: MessageFlags.Ephemeral });
        }
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const formId = ctx.options.getString("form_id", true);
        const period = TALLY_PERIODS.find((value) => value === ctx.options.getString("period")) ?? "30d";
        try {
            const access = await getTallyInsightsAccess(prisma, ctx.guild, formId, ctx.user.id);
            if ("error" in access) return ctx.interaction.editReply(access.error);

            const client = createTallyClient(access.apiKey);
            let report: string;
            if (ctx.options.getSubcommand() === "dropoff") {
                report = formatTallyDropOff(access.formName, period, await client.getDropOff(formId, period));
            } else {
                const [metrics, visits, counts, dimensions] = await Promise.all([
                    client.getMetrics(formId, period),
                    client.getVisits(formId, period),
                    client.getSubmissionCounts(formId, period),
                    client.getDimensions(formId, period),
                ]);
                report = formatTallyAnalytics(access.formName, period, { metrics, visits, counts, dimensions });
            }

            return ctx.interaction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(report.length > 3900 ? `${report.slice(0, 3899)}…` : report),
                )],
                allowedMentions: { parse: [] },
            });
        } catch (error) {
            return ctx.interaction.editReply(describeTallyError(error));
        }
    },
});
