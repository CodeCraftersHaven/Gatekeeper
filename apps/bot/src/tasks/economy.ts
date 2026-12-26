import { scheduledTask } from '@sern/handler';
import { ComponentType } from 'discord.js';
import { craftStatusResponse } from '#utils';

export default scheduledTask({
  timezone: 'UTC',
  trigger: '* * * * *',
  async execute(_, sdt) {
    const client = sdt.deps['@sern/client'];
    const prisma = sdt.deps.prisma;
    const now = new Date();
    const [plots, jobs] = await Promise.all([
      prisma.economyFarmPlot.findMany({ where: { readyAt: { lte: now }, completionNotifiedAt: null, notificationChannelId: { not: '' }, notificationMessageId: { not: '' } } }),
      prisma.economyCraftJob.findMany({ where: { readyAt: { lte: now }, completionNotifiedAt: null, notificationChannelId: { not: '' }, notificationMessageId: { not: '' } } }),
    ]);

    for (const plot of plots) {
      const channel = await client.channels.fetch(plot.notificationChannelId).catch(() => null);
      const message = channel?.isTextBased() ? await channel.messages.fetch(plot.notificationMessageId).catch(() => null) : null;
      if (message) await message.reply(`<@${plot.userId}> 🌾 Your **${plot.crop}** is ready to harvest!`).catch(() => undefined);
      await prisma.economyFarmPlot.update({ where: { id: plot.id }, data: { completionNotifiedAt: now } });
    }
    for (const job of jobs) {
      try {
        const channel = await client.channels.fetch(job.notificationChannelId);
        const message = channel?.isTextBased() ? await channel.messages.fetch(job.notificationMessageId) : null;
        if (!message) {
          console.error(`[ECONOMY] Could not find craft status message for job ${job.id}.`);
          continue;
        }
        const isFarmPanel = message.components.some(row =>
          row.type === ComponentType.ActionRow &&
          row.components.some(component =>
            component.type === ComponentType.Button &&
            component.customId?.startsWith('farm-') === true,
          ),
        );
        if (isFarmPanel) {
          await message.reply(`<@${job.userId}> 🍞 Your **${job.output}** is ready to collect!`);
          await prisma.economyCraftJob.updateMany({
            where: { id: job.id, completionNotifiedAt: null },
            data: { completionNotifiedAt: now },
          });
          continue;
        }
        const response = craftStatusResponse(
          job.userId,
          job.id,
          `<@${job.userId}> **${job.output}** is ready. Collect it into your warehouse.`,
          'Meal ready',
          false,
        );
        await message.edit({ components: response.components });
        await prisma.economyCraftJob.updateMany({
          where: { id: job.id, completionNotifiedAt: null },
          data: { completionNotifiedAt: now },
        });
      } catch (error) {
        console.error(`[ECONOMY] Failed to enable collection for craft job ${job.id}:`, error);
      }
    }
  },
});
