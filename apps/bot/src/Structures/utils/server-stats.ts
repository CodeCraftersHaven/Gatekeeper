import type { Guild } from 'discord.js';

export function getServerMemberCounts(guild: Guild, unverifiedRoleId: string) {
  let userCount = 0;
  let botCount = 0;
  let unverifiedCount = 0;

  for (const member of guild.members.cache.values()) {
    if (member.user.bot) {
      botCount++;
    } else if (unverifiedRoleId && member.roles.cache.has(unverifiedRoleId)) {
      unverifiedCount++;
    } else {
      userCount++;
    }
  }

  return { allCount: guild.memberCount, userCount, botCount, unverifiedCount };
}
