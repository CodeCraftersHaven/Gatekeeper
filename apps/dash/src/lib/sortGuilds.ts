import type { Guild } from "@gatekeeper/types";

function guildPriority(guild: Guild): number {
  if (!guild.administrator) return 2;
  return guild.botInGuild ? 0 : 1;
}

export function sortGuilds(guilds: Guild[]): Guild[] {
  return [...guilds].sort(
    (a, b) =>
      guildPriority(a) - guildPriority(b) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}
