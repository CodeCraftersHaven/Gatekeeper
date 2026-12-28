import { commandModule, CommandType } from "@sern/handler";
import {
    ActionRowBuilder,
    ApplicationCommandOptionType,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} from "discord.js";
import { ButtonStyle as DiscordButtonStyle, ComponentType } from "discord-api-types/v10";
import type { APIActionRowComponent, APIButtonComponentWithSKUId } from "discord-api-types/v10";
import { env, getPremiumSkuIds, hasPremiumAccess } from "#utils";

export default commandModule({
    type: CommandType.Slash,
    description: "Check or subscribe to Gatekeeper premium.",
    options: [
        {
            name: "status",
            description: "Check your premium status.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "subscribe",
            description: "Choose a premium subscription provider.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "provider",
                    description: "Where you want to subscribe",
                    type: ApplicationCommandOptionType.String,
                    choices: [
                        { name: "Discord", value: "discord" },
                        { name: "Stripe — $0.50/month", value: "stripe" },
                    ],
                    required: true,
                },
            ],
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        const hasPremium = await hasPremiumAccess(prisma, ctx.user.id, ctx.guildId ?? undefined);
        const subcommand = ctx.options.getSubcommand();

        if (subcommand === "status") {
            return ctx.reply({
                content: hasPremium
                    ? "You have access to Gatekeeper premium."
                    : "You do not currently have Gatekeeper premium. Use `/premium subscribe` to subscribe.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (hasPremium) {
            return ctx.reply({
                content: "You already have access to Gatekeeper premium.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const provider = ctx.options.getString("provider", true);
        if (provider === "discord") {
            const skuIds = [...await getPremiumSkuIds(ctx.client)];
            if (skuIds.length === 0) {
                return ctx.reply({
                    content: "No Discord subscription SKU is available for this application yet.",
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (skuIds.length > 25) {
                return ctx.reply({
                    content: "Too many Discord subscription SKUs are configured to display purchase options.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const components: APIActionRowComponent<APIButtonComponentWithSKUId>[] = [];
            for (let index = 0; index < skuIds.length; index += 5) {
                components.push({
                    type: ComponentType.ActionRow,
                    components: skuIds.slice(index, index + 5).map((skuId) => ({
                        type: ComponentType.Button,
                        style: DiscordButtonStyle.Premium,
                        sku_id: skuId,
                    })),
                });
            }

            return ctx.reply({
                content: "Choose a Discord premium subscription:",
                components,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!env.STRIPE_PAYMENT_LINK_URL || !env.STRIPE_PREMIUM_PRICE_ID) {
            return ctx.reply({
                content: "Stripe subscriptions are not configured yet.",
                flags: MessageFlags.Ephemeral,
            });
        }

        try {
            const checkoutUrl = new URL(env.STRIPE_PAYMENT_LINK_URL);
            if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "buy.stripe.com") {
                throw new Error("STRIPE_PAYMENT_LINK_URL must be an https://buy.stripe.com payment link");
            }
            checkoutUrl.searchParams.set("client_reference_id", ctx.user.id);

            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setLabel("Subscribe with Stripe — $0.50/month")
                    .setStyle(ButtonStyle.Link)
                    .setURL(checkoutUrl.toString()),
            );

            return ctx.reply({
                content: "Complete checkout to activate your premium access.",
                components: [row],
                flags: MessageFlags.Ephemeral,
            });
        } catch (error) {
            console.error("[Premium] Invalid Stripe payment link configuration:", error);
            return ctx.reply({
                content: "Stripe checkout is temporarily unavailable. Please contact a bot owner.",
                flags: MessageFlags.Ephemeral,
            });
        }
    },
});
