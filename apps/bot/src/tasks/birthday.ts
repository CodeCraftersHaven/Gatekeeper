import { scheduledTask } from '@sern/handler';
import { getRandomMessage, today } from '#utils';

export default scheduledTask({
  timezone: 'America/Chicago',
  trigger: '0 7 * * *',
  async execute(_, sdt) {
    const [c, i, p] = [sdt.deps['@sern/client'], sdt.deps['task-logger'], sdt.deps.prisma];
    const entries = await p.birthdayEntry.findMany({
      where: { date: today() },
      include: { subscriptions: { include: { birthday: { include: { settings: true } } } } }
    });

    const guildBirthdays = new Map<string, string[]>();

    for (const entry of entries) {
      for (const subscription of entry.subscriptions) {
        if (!subscription.birthday.settings.enabled) continue;
        const guildId = subscription.gID;
        if (!guildBirthdays.has(guildId)) {
          guildBirthdays.set(guildId, []);
        }
        guildBirthdays.get(guildId)!.push(`<@${entry.userID}>`);
      }
    }

    for (const [guildId, userIds] of guildBirthdays) {
      const guild = c.guilds.cache.get(guildId);
      if (!guild) continue;

      await guild.members.fetch();

      const birthdayData = await p.birthday.findUnique({
        where: { gID: guildId },
        include: { settings: true }
      });

      if (!birthdayData?.settings.announceChannelId) continue;

      const birthdayChannel = guild.channels.cache.get(birthdayData.settings.announceChannelId);
      if (!birthdayChannel || !birthdayChannel.isTextBased()) continue;

      const message = `@everyone, We have ${userIds.length > 1 ? 'some birthdays' : 'a birthday'} today!\n${getRandomMessage(userIds)}`;
      await birthdayChannel.send(message);
    }
  }
});
