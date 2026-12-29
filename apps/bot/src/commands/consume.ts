import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, PermissionFlagsBits } from 'discord.js';
import { economyResponse, getGamingChannelError, IntegrationContextType, inventoryId, isRecipeBoostKey, recipeBoostChoices, recipeBoosts } from '#utils';
import { publishConfig } from '#plugins';

export default commandModule({
    type: CommandType.Slash,
    description: 'Consume a crafted meal for an economy boost.',
    plugins: [publishConfig({ defaultMemberPermissions: PermissionFlagsBits.UseApplicationCommands, contexts: [IntegrationContextType.GUILD], integrationTypes: ['Guild'] })],
    options: [{
        type: ApplicationCommandOptionType.String,
        name: 'recipe',
        description: 'Crafted meal to consume.',
        required: true,
        choices: recipeBoostChoices,
    }],
    async execute(ctx, { deps }) {
        if (!ctx.inGuild || !ctx.guildId) {
            return ctx.reply(economyResponse('This command can only be used in a server.', 'Economy unavailable'));
        }

        const userId = ctx.user.id;
        const serverId = ctx.guildId;
        const gamingChannelError = await getGamingChannelError(deps.prisma, serverId, ctx.channelId);
        if (gamingChannelError) return ctx.reply(economyResponse(gamingChannelError, 'Gaming channel required'));
        const recipeKey = ctx.options.getString('recipe', true);
        if (!isRecipeBoostKey(recipeKey)) {
            return ctx.reply(economyResponse('That meal cannot be consumed for a boost.', 'Meal unavailable'));
        }
        const recipe = recipeBoosts[recipeKey];
        const now = new Date();
        const consumed = await deps.prisma.$transaction(async transaction => {
            const [inventory, warehouse] = await Promise.all([
                transaction.economyItem.findUnique({
                    where: { userId_serverId_item: { userId, serverId, item: recipe.item } },
                }),
                transaction.economyWarehouseItem.findUnique({
                    where: { userId_serverId_item: { userId, serverId, item: recipe.item } },
                }),
            ]);

            let source: 'inventory' | 'warehouse' | null = null;
            if (inventory && inventory.quantity > 0) {
                const removed = await transaction.economyItem.updateMany({
                    where: { userId, serverId, item: recipe.item, quantity: { gte: 1 } },
                    data: { quantity: { decrement: 1 } },
                });
                if (removed.count) source = 'inventory';
            }
            if (!source && warehouse && warehouse.quantity > 0) {
                const removed = await transaction.economyWarehouseItem.updateMany({
                    where: { userId, serverId, item: recipe.item, quantity: { gte: 1 } },
                    data: { quantity: { decrement: 1 } },
                });
                if (removed.count) source = 'warehouse';
            }
            if (!source) return null;

            const previousBoost = await transaction.economyBoost.findUnique({
                where: { userId_serverId: { userId, serverId } },
            });
            const activeBoost = previousBoost && previousBoost.expiresAt > now ? previousBoost : null;
            const expiresAt = new Date(Math.max(now.getTime(), activeBoost?.expiresAt.getTime() ?? 0) + recipe.minutes * 60_000);
            const multiplier = Math.max(activeBoost?.multiplier ?? 1, recipe.multiplier);
            const effectiveRecipe = activeBoost && activeBoost.multiplier >= recipe.multiplier ? activeBoost.recipe : recipeKey;
            await transaction.economyBoost.upsert({
                where: { userId_serverId: { userId, serverId } },
                update: { recipe: effectiveRecipe, multiplier, expiresAt },
                create: {
                    id: inventoryId(userId, serverId, 'boost'),
                    userId,
                    serverId,
                    recipe: effectiveRecipe,
                    multiplier,
                    expiresAt,
                },
            });
            return { expiresAt, multiplier, source };
        });

        if (!consumed) {
            return ctx.reply(economyResponse(`You do not have **${recipe.item}** in your inventory or warehouse.`, 'Meal unavailable'));
        }
        return ctx.reply(economyResponse(
            `Consumed **${recipe.item}** from your ${consumed.source}. Your boost is now **${Math.round((consumed.multiplier - 1) * 100)}%** and expires <t:${Math.floor(consumed.expiresAt.getTime() / 1000)}:R>. Boost durations stack; only the strongest active effect applies.`,
            'Meal boost active',
        ));
    },
});
