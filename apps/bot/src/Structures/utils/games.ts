import { InfoCardBuilder } from '@gatekeeper/canvas';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import type { PrismaClient } from '@prisma/client';
import {
  awardItem,
  checkCooldown,
  crops,
  economyLabels,
  ensureItemDefinitions,
  ensureWallet,
  farmId,
  getActiveEconomyBoost,
  inventoryId,
  itemEmoji,
  randomItem,
  recipes,
} from './economy.js';

type GameHubPage = 'home' | 'adventure' | 'farm' | 'inventory' | 'market';
type GameHubViewer = {
  userId: string;
  serverId: string;
  username: string;
  nickname?: string | null;
};

const seedPrices: Record<string, number> = {
  'Wheat Seed': 20,
  'Carrot Seed': 30,
  'Apple Seed': 45,
};

const pages: Record<GameHubPage, { title: string; color: number }> = {
  home: { title: 'Your camp', color: 0x14b8a6 },
  adventure: { title: 'Adventure board', color: 0x8b5cf6 },
  farm: { title: 'Homestead', color: 0x22c55e },
  inventory: { title: 'Backpack', color: 0xf59e0b },
  market: { title: 'Trading post', color: 0x38bdf8 },
};

function hubButton(ownerId: string, action: string, label: string, style = ButtonStyle.Secondary) {
  return new ButtonBuilder()
    .setCustomId(`gamehub:${ownerId}:${action}`)
    .setLabel(label)
    .setStyle(style);
}

function gameHubButtons(ownerId: string, page: GameHubPage) {
  if (page === 'home') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        hubButton(ownerId, 'adventure', 'Adventure', ButtonStyle.Primary),
        hubButton(ownerId, 'farm', 'Farm & kitchen', ButtonStyle.Success),
        hubButton(ownerId, 'inventory', 'Backpack'),
        hubButton(ownerId, 'market', 'Trading post'),
        hubButton(ownerId, 'refresh', 'Refresh')
      ),
    ];
  }

  if (page === 'adventure') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        hubButton(ownerId, 'hunt', 'Scavenger hunt', ButtonStyle.Primary),
        hubButton(ownerId, 'fish', 'Go fishing', ButtonStyle.Primary),
        hubButton(ownerId, 'heist', 'Start a heist'),
        hubButton(ownerId, 'sell-loot', 'Sell all loot', ButtonStyle.Success),
        hubButton(ownerId, 'home', 'Camp')
      ),
    ];
  }

  if (page === 'farm') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        hubButton(ownerId, 'seed-wheat', 'Wheat · 20', ButtonStyle.Success),
        hubButton(ownerId, 'seed-carrot', 'Carrot · 30', ButtonStyle.Success),
        hubButton(ownerId, 'seed-apple', 'Apple · 45', ButtonStyle.Success),
        hubButton(ownerId, 'harvest', 'Harvest'),
        hubButton(ownerId, 'kitchen', 'Kitchen')
      ),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        hubButton(ownerId, 'home', 'Camp'),
        hubButton(ownerId, 'inventory', 'Backpack'),
        hubButton(ownerId, 'refresh', 'Refresh')
      ),
    ];
  }

  if (page === 'market') {
    return [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        hubButton(ownerId, 'sell-loot', 'Sell all loot', ButtonStyle.Success),
        hubButton(ownerId, 'home', 'Camp', ButtonStyle.Primary),
        hubButton(ownerId, 'adventure', 'Adventure'),
        hubButton(ownerId, 'farm', 'Farm & kitchen'),
        hubButton(ownerId, 'refresh', 'Refresh')
      ),
    ];
  }

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      hubButton(ownerId, 'home', 'Camp', ButtonStyle.Primary),
      hubButton(ownerId, 'adventure', 'Adventure'),
      hubButton(ownerId, 'farm', 'Farm & kitchen'),
      hubButton(ownerId, 'market', 'Trading post'),
      hubButton(ownerId, 'refresh', 'Refresh')
    ),
  ];
}

async function buildGameHubPage(
  prisma: PrismaClient,
  viewer: GameHubViewer,
  page: GameHubPage,
  notice?: string
) {
  const [labels, wallet, inventory, plot, kitchen, boost, definitions] = await Promise.all([
    economyLabels(prisma, viewer.serverId),
    prisma.moneyWallet.findUnique({
      where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
    }),
    prisma.economyItem.findMany({
      where: { userId: viewer.userId, serverId: viewer.serverId, quantity: { gt: 0 } },
      orderBy: { item: 'asc' },
    }),
    prisma.economyFarmPlot.findUnique({
      where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
    }),
    prisma.economyCraftJob.findUnique({
      where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
    }),
    getActiveEconomyBoost(prisma, viewer.userId, viewer.serverId),
    ensureItemDefinitions(prisma, viewer.serverId),
  ]);

  const embed = new EmbedBuilder()
    .setColor(pages[page].color)
    .setTitle(`${pages[page].title} · ${viewer.username}`)
    .setImage('attachment://gatekeeper-arcade.png');

  if (notice) embed.setDescription(notice);

  if (page === 'home') {
    embed.addFields(
      {
        name: '👛 Wallet',
        value: `**${wallet?.wallet ?? 0} ${labels.currencyName}**`,
        inline: true,
      },
      {
        name: '🎒 Items',
        value: `**${inventory.reduce((total, item) => total + item.quantity, 0)}** in your backpack`,
        inline: true,
      },
      {
        name: '✨ Active boost',
        value: boost
          ? `**${Math.round((boost.multiplier - 1) * 100)}%** until <t:${Math.floor(boost.expiresAt.getTime() / 1000)}:R>`
          : 'No boost active',
        inline: true,
      },
      {
        name: 'Your next move',
        value:
          'Explore for loot, grow a crop, or check your backpack. Buttons keep everything in this panel.',
      }
    );
  } else if (page === 'adventure') {
    const hunt = definitions.filter((item) => item.game === 'scavenger-hunt');
    const fishing = definitions.filter((item) => item.game === 'fishing');
    embed.addFields(
      {
        name: '🧭 Scavenger hunt',
        value: hunt.length
          ? `Find ${hunt
            .slice(0, 3)
            .map((item) => item.item)
            .join(', ')} and sell your finds at the trading post.`
          : 'No scavenger items are configured yet.',
        inline: true,
      },
      {
        name: '🎣 Fishing',
        value: fishing.length
          ? `Catch ${fishing
            .slice(0, 3)
            .map((item) => item.item)
            .join(', ')} and trade your haul.`
          : 'No fishing items are configured yet.',
        inline: true,
      },
      {
        name: '🤝 Co-op heist',
        value:
          'Start a timed heist here, then share its session ID so friends can join with `/game session-join`.',
      }
    );
  } else if (page === 'farm') {
    embed.addFields(
      {
        name: '🌱 Field',
        value: plot
          ? `**${plot.crop}** is growing. Ready <t:${Math.floor(plot.readyAt.getTime() / 1000)}:R>.`
          : 'Empty. Choose a seed to plant; if you do not own one, it will be bought for the shown price.',
        inline: true,
      },
      {
        name: '🍳 Kitchen',
        value: kitchen
          ? `**${kitchen.output}** ${kitchen.readyAt.getTime() <= Date.now() ? 'is ready to collect' : `will be ready <t:${Math.floor(kitchen.readyAt.getTime() / 1000)}:R>`}.`
          : `Idle. Bread needs ${recipes.bread.ingredients.Wheat} Wheat.`,
        inline: true,
      }
    );
  } else if (page === 'inventory') {
    const lines = inventory
      .slice(0, 12)
      .map(
        (item) =>
          `${itemEmoji(item.item, definitions.find((definition) => definition.item === item.item)?.game ?? '')} **${item.item}** · ${item.quantity}`
      );
    embed.setDescription(
      lines.length
        ? lines.join('\n')
        : 'Your backpack is empty. Explore or fish to find your first items.'
    );
    if (inventory.length > lines.length) {
      embed.setFooter({ text: `Showing ${lines.length} of ${inventory.length} item types.` });
    }
  } else {
    const bestPrices = definitions
      .filter(
        (item) => item.value > 0 && (item.game === 'scavenger-hunt' || item.game === 'fishing')
      )
      .sort((left, right) => right.value - left.value)
      .slice(0, 8)
      .map(
        (item) =>
          `${itemEmoji(item.item, item.game)} **${item.item}** · ${item.value} ${labels.currencyName}`
      );
    embed.setDescription(
      [
        'Sell loot from the adventure board. Seeds can be bought directly from the farm.',
        '',
        '### Market board',
        ...(bestPrices.length ? bestPrices : ['No items are currently listed.']),
      ].join('\n')
    );
  }

  const canvas = await new InfoCardBuilder({
    backgroundColor: {
      background: '#0b1020',
      waves: `#${pages[page].color.toString(16).padStart(6, '0')}`,
    },
    mainText: {
      content: notice ? `${pages[page].title.toUpperCase()} · ${notice}` : pages[page].title.toUpperCase(),
      color: '#f8fafc',
      font: 'Arial',
      size: 40,
      weight: '800',
    },
  }).build();

  return {
    embeds: [embed],
    components: gameHubButtons(viewer.userId, page),
    attachments: [],
    files: [new AttachmentBuilder(canvas.toBuffer('image/png'), { name: 'gatekeeper-arcade.png' })],
  };

  return { embeds: [embed], components: gameHubButtons(viewer.userId, page) };
}

export async function createGameHub(prisma: PrismaClient, viewer: GameHubViewer) {
  await ensureWallet(
    prisma,
    viewer.userId,
    viewer.serverId,
    viewer.username,
    viewer.nickname ?? null
  );

  const panel = await buildGameHubPage(
    prisma,
    viewer,
    'home',
    'A fresh start for your next adventure.'
  );
  return {
    ...panel,
    flags: Number(MessageFlags.Ephemeral),
  };
}

async function plantCrop(prisma: PrismaClient, viewer: GameHubViewer, seed: string) {
  const crop = crops.get(seed);
  if (!crop) return 'That seed is not available.';
  const { currencyName } = await economyLabels(prisma, viewer.serverId);

  const plot = await prisma.economyFarmPlot.findUnique({
    where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
  });
  if (plot) return `Your field already has **${plot.crop}** growing.`;

  const seedItem = await prisma.economyItem.findUnique({
    where: {
      userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: seed },
    },
  });
  const wallet = await prisma.moneyWallet.findUnique({
    where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
  });
  const price = seedPrices[seed];
  if ((!seedItem || seedItem.quantity < 1) && (wallet?.wallet ?? 0) < price) {
    return `You need **${price} ${currencyName}** or one **${seed}** to plant this crop.`;
  }

  const boost = await getActiveEconomyBoost(prisma, viewer.userId, viewer.serverId);
  const plantedAt = new Date();
  const readyAt = new Date(
    plantedAt.getTime() + (crop.minutes * 60_000) / (boost?.multiplier ?? 1)
  );
  const result = await prisma.$transaction(async (transaction) => {
    if (!seedItem || seedItem.quantity < 1) {
      const charged = await transaction.moneyWallet.updateMany({
        where: {
          userId: viewer.userId,
          serverId: viewer.serverId,
          wallet: { gte: price },
        },
        data: { wallet: { decrement: price } },
      });
      if (!charged.count) return false;
      await transaction.economyItem.upsert({
        where: {
          userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: seed },
        },
        update: { quantity: { increment: 1 } },
        create: {
          id: inventoryId(viewer.userId, viewer.serverId, seed),
          userId: viewer.userId,
          serverId: viewer.serverId,
          item: seed,
          quantity: 1,
        },
      });
    }

    await transaction.economyItem.update({
      where: {
        userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: seed },
      },
      data: { quantity: { decrement: 1 } },
    });
    await transaction.economyFarmPlot.create({
      data: {
        id: farmId(viewer.userId, viewer.serverId),
        userId: viewer.userId,
        serverId: viewer.serverId,
        seed,
        crop: crop.crop,
        plantedAt,
        readyAt,
      },
    });
    return true;
  });

  if (!result) return `Your wallet no longer has enough ${currencyName} for **${seed}**.`;
  return `You planted **${seed}**. **${crop.crop}** will be ready <t:${Math.floor(readyAt.getTime() / 1000)}:R>.`;
}

async function harvestCrop(prisma: PrismaClient, viewer: GameHubViewer) {
  const plot = await prisma.economyFarmPlot.findUnique({
    where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
  });
  if (!plot) return 'Your field is empty. Choose a seed to start growing.';
  if (plot.readyAt.getTime() > Date.now()) {
    return `**${plot.crop}** is still growing. It will be ready <t:${Math.floor(plot.readyAt.getTime() / 1000)}:R>.`;
  }

  const boost = await getActiveEconomyBoost(prisma, viewer.userId, viewer.serverId);
  const quantity = Math.max(
    2,
    Math.floor((Math.floor(Math.random() * 3) + 2) * (boost?.multiplier ?? 1))
  );
  await prisma.$transaction(async (transaction) => {
    await transaction.economyFarmPlot.delete({ where: { id: plot.id } });
    await transaction.economyItem.upsert({
      where: {
        userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: plot.crop },
      },
      update: { quantity: { increment: quantity } },
      create: {
        id: inventoryId(viewer.userId, viewer.serverId, plot.crop),
        userId: viewer.userId,
        serverId: viewer.serverId,
        item: plot.crop,
        quantity,
      },
    });
  });
  return `Harvested **${quantity}x ${plot.crop}**.`;
}

async function useKitchen(prisma: PrismaClient, viewer: GameHubViewer) {
  const job = await prisma.economyCraftJob.findUnique({
    where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
  });
  if (job) {
    if (job.readyAt.getTime() > Date.now()) {
      return `The kitchen is still making **${job.output}**. Ready <t:${Math.floor(job.readyAt.getTime() / 1000)}:R>.`;
    }
    await prisma.$transaction(async (transaction) => {
      await transaction.economyCraftJob.delete({ where: { id: job.id } });
      await transaction.economyItem.upsert({
        where: {
          userId_serverId_item: {
            userId: viewer.userId,
            serverId: viewer.serverId,
            item: job.output,
          },
        },
        update: { quantity: { increment: job.quantity } },
        create: {
          id: inventoryId(viewer.userId, viewer.serverId, job.output),
          userId: viewer.userId,
          serverId: viewer.serverId,
          item: job.output,
          quantity: job.quantity,
        },
      });
    });
    return `Collected **${job.quantity}x ${job.output}** from the kitchen.`;
  }

  const recipe = recipes.bread;
  const wheat = await prisma.economyItem.findUnique({
    where: {
      userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: 'Wheat' },
    },
  });
  if (!wheat || wheat.quantity < recipe.ingredients.Wheat)
    return 'You need **2 Wheat** to make bread.';
  const boost = await getActiveEconomyBoost(prisma, viewer.userId, viewer.serverId);
  const startedAt = new Date();
  const readyAt = new Date(
    startedAt.getTime() + (recipe.minutes * 60_000) / (boost?.multiplier ?? 1)
  );
  await prisma.$transaction([
    prisma.economyItem.update({
      where: {
        userId_serverId_item: { userId: viewer.userId, serverId: viewer.serverId, item: 'Wheat' },
      },
      data: { quantity: { decrement: recipe.ingredients.Wheat } },
    }),
    prisma.economyCraftJob.create({
      data: {
        id: farmId(viewer.userId, viewer.serverId),
        userId: viewer.userId,
        serverId: viewer.serverId,
        recipe: 'bread',
        output: recipe.output,
        readyAt,
        startedAt,
      },
    }),
  ]);
  return `Started baking **${recipe.output}**. Collect it <t:${Math.floor(readyAt.getTime() / 1000)}:R>.`;
}

async function sellAdventureLoot(prisma: PrismaClient, viewer: GameHubViewer) {
  const definitions = await ensureItemDefinitions(prisma, viewer.serverId);
  const marketPrices = new Map(
    definitions
      .filter((definition) => definition.game === 'scavenger-hunt' || definition.game === 'fishing')
      .map((definition) => [definition.item, definition.value])
  );
  const items = await prisma.economyItem.findMany({
    where: {
      userId: viewer.userId,
      serverId: viewer.serverId,
      quantity: { gt: 0 },
      item: { in: [...marketPrices.keys()] },
    },
  });
  const total = items.reduce(
    (sum, item) => sum + item.quantity * (marketPrices.get(item.item) ?? 0),
    0
  );
  if (!items.length || total <= 0) return 'No scavenger or fishing loot to sell yet.';

  await prisma.$transaction(async (transaction) => {
    for (const item of items) {
      await transaction.economyItem.update({
        where: {
          userId_serverId_item: {
            userId: viewer.userId,
            serverId: viewer.serverId,
            item: item.item,
          },
        },
        data: { quantity: { decrement: item.quantity } },
      });
    }
    await transaction.moneyWallet.update({
      where: { userId_serverId: { userId: viewer.userId, serverId: viewer.serverId } },
      data: { wallet: { increment: total } },
    });
  });
  return `Sold **${items.reduce((sum, item) => sum + item.quantity, 0)} items** for **${total} ${(await economyLabels(prisma, viewer.serverId)).currencyName}**.`;
}

async function startHeist(prisma: PrismaClient, viewer: GameHubViewer) {
  const existing = await prisma.economyGameSession.findFirst({
    where: { serverId: viewer.serverId, leaderId: viewer.userId, status: 'active' },
  });
  if (existing) return `You already have an active heist: \`${existing.id}\`.`;

  const startedAt = new Date();
  const readyAt = new Date(startedAt.getTime() + 30 * 60_000);
  const session = await prisma.economyGameSession.create({
    data: {
      id: `${viewer.serverId}-${viewer.userId}-${Date.now()}`,
      serverId: viewer.serverId,
      game: 'heist',
      leaderId: viewer.userId,
      invitesOpen: true,
      startedAt,
      readyAt,
      participants: { create: [{ userId: viewer.userId }] },
    },
  });
  return `Heist **${session.id}** is underway and ready <t:${Math.floor(readyAt.getTime() / 1000)}:R>. Share the ID so friends can join with \`/game session-join\`.`;
}

export async function handleGameHubInteraction(
  interaction: ButtonInteraction,
  prisma: PrismaClient
) {
  const [prefix, ownerId, action] = interaction.customId.split(':');
  if (
    prefix !== 'gamehub' ||
    !ownerId ||
    !action ||
    ownerId !== interaction.user.id ||
    !interaction.guildId
  )
    return false;

  const viewer: GameHubViewer = {
    userId: ownerId,
    serverId: interaction.guildId,
    username: interaction.user.username,
  };
  let page: GameHubPage = 'home';
  let notice: string | undefined;

  if (
    action === 'adventure' ||
    action === 'farm' ||
    action === 'inventory' ||
    action === 'market' ||
    action === 'home'
  ) {
    page = action;
  } else if (action === 'refresh') {
    page = 'home';
    notice = 'Your camp is up to date.';
  } else if (action === 'hunt' || action === 'fish') {
    page = 'adventure';
    const activity = action === 'hunt' ? 'scavenger-hunt' : 'fishing';
    const wait = checkCooldown(ownerId, interaction.guildId, activity);
    if (wait) {
      return void (await interaction.reply({
        content: `Take a breather. You can try again in **${wait}s**.`,
        flags: MessageFlags.Ephemeral,
      }));
    }
    const definitions = await ensureItemDefinitions(prisma, interaction.guildId);
    const item = randomItem(definitions.filter((definition) => definition.game === activity));
    if (!item) {
      return void (await interaction.reply({
        content: 'This activity has no rewards configured yet.',
        flags: MessageFlags.Ephemeral,
      }));
    }
    const boost = await getActiveEconomyBoost(prisma, ownerId, interaction.guildId);
    const quantity = Math.max(1, Math.floor(Math.random() * 2 * (boost?.multiplier ?? 1)) + 1);
    await awardItem(prisma, ownerId, interaction.guildId, item.item, quantity);
    notice = `${action === 'hunt' ? '🧭' : '🎣'} Found **${quantity}x ${item.item}**. The market pays **${item.value}** each.`;
  } else if (action === 'seed-wheat' || action === 'seed-carrot' || action === 'seed-apple') {
    page = 'farm';
    const seed =
      action === 'seed-wheat'
        ? 'Wheat Seed'
        : action === 'seed-carrot'
          ? 'Carrot Seed'
          : 'Apple Seed';
    notice = await plantCrop(prisma, viewer, seed);
  } else if (action === 'harvest') {
    page = 'farm';
    notice = await harvestCrop(prisma, viewer);
  } else if (action === 'kitchen') {
    page = 'farm';
    notice = await useKitchen(prisma, viewer);
  } else if (action === 'sell-loot') {
    page = 'market';
    notice = await sellAdventureLoot(prisma, viewer);
  } else if (action === 'heist') {
    page = 'adventure';
    notice = await startHeist(prisma, viewer);
  } else {
    return false;
  }

  return void (await interaction.update(await buildGameHubPage(prisma, viewer, page, notice)));
}
