import { PremiumProvider } from "@gatekeeper/database";
import { env } from "@gatekeeper/config";
import Stripe from "stripe";
import type { FastifyInstance } from "fastify";

function subscriptionExpiry(subscription: Stripe.Subscription) {
    const currentPeriodEnd = Math.max(
        0,
        ...subscription.items.data.map((item) => item.current_period_end),
    );
    return currentPeriodEnd ? new Date(currentPeriodEnd * 1000) : null;
}

function matchesPremiumPrice(subscription: Stripe.Subscription) {
    return subscription.items.data.some((item) => item.price.id === env.STRIPE_PREMIUM_PRICE_ID);
}

function hasActiveAccess(subscription: Stripe.Subscription) {
    return (
        (subscription.status === "active" || subscription.status === "trialing") &&
        subscriptionExpiry(subscription) !== null &&
        matchesPremiumPrice(subscription)
    );
}

export default async function premiumRoutes(fastify: FastifyInstance) {
    fastify.post("/stripe/webhook", { config: { rawBody: true } }, async (request, reply) => {
        if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_PREMIUM_PRICE_ID) {
            fastify.log.error("Stripe webhook received before Stripe credentials were configured.");
            return reply.code(503).send({ error: "Stripe webhook is not configured." });
        }

        const signature = request.headers["stripe-signature"];
        if (typeof signature !== "string" || !request.rawBody) {
            return reply.code(400).send({ error: "Missing Stripe signature or request body." });
        }

        const stripe = new Stripe(env.STRIPE_SECRET_KEY);
        let event: Stripe.Event;
        try {
            event = stripe.webhooks.constructEvent(
                request.rawBody,
                signature,
                env.STRIPE_WEBHOOK_SECRET,
            );
        } catch {
            return reply.code(400).send({ error: "Invalid Stripe webhook signature." });
        }

        try {
            if (event.type === "checkout.session.completed") {
                const session = event.data.object;
                if (session.mode === "subscription" && session.client_reference_id) {
                    const subscriptionId = typeof session.subscription === "string"
                        ? session.subscription
                        : session.subscription?.id;

                    if (subscriptionId) {
                        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
                        if (!matchesPremiumPrice(subscription)) {
                            fastify.log.error(
                                { sessionId: session.id, subscriptionId },
                                "Stripe checkout did not use the configured premium price.",
                            );
                        }
                        await fastify.prisma.premiumEntitlement.upsert({
                            where: {
                                provider_externalId: {
                                    provider: PremiumProvider.STRIPE,
                                    externalId: subscription.id,
                                },
                            },
                            update: {
                                userId: session.client_reference_id,
                                active: hasActiveAccess(subscription),
                                expiresAt: subscriptionExpiry(subscription),
                            },
                            create: {
                                userId: session.client_reference_id,
                                provider: PremiumProvider.STRIPE,
                                externalId: subscription.id,
                                active: hasActiveAccess(subscription),
                                expiresAt: subscriptionExpiry(subscription),
                            },
                        });
                    } else {
                        fastify.log.error(
                            { sessionId: session.id },
                            "Stripe checkout completed without a subscription ID.",
                        );
                    }
                } else {
                    fastify.log.error(
                        { sessionId: session.id },
                        "Stripe checkout completed without subscription mode or a user reference.",
                    );
                }
            } else if (
                event.type === "customer.subscription.updated" ||
                event.type === "customer.subscription.deleted"
            ) {
                const subscription = event.data.object;
                if (!matchesPremiumPrice(subscription)) {
                    fastify.log.error(
                        { subscriptionId: subscription.id },
                        "Stripe subscription no longer includes the configured premium price.",
                    );
                }
                await fastify.prisma.premiumEntitlement.updateMany({
                    where: {
                        provider: PremiumProvider.STRIPE,
                        externalId: subscription.id,
                    },
                    data: {
                        active: hasActiveAccess(subscription),
                        expiresAt: subscriptionExpiry(subscription),
                    },
                });
            }
        } catch (error) {
            fastify.log.error({ err: error, eventId: event.id }, "Failed to process Stripe webhook.");
            return reply.code(500).send({ error: "Stripe webhook processing failed." });
        }

        return reply.send({ received: true });
    });
}
