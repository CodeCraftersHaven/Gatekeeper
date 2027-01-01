import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Guild } from "@gatekeeper/types";
import { sortGuilds } from "../src/lib/sortGuilds.ts";

function guild(name: string, administrator: boolean, botInGuild: boolean): Guild {
  return {
    id: name,
    name,
    icon: null,
    owner: false,
    administrator,
    botInGuild,
    inviteUrl: null,
  };
}

test("sorts manageable, invitable, and unavailable servers alphabetically within each group", () => {
  const guilds = [
    guild("zulu", false, true),
    guild("Zulu", true, false),
    guild("zulu", true, true),
    guild("alpha", false, false),
    guild("alpha", true, false),
    guild("Alpha", true, true),
    guild("beta", false, true),
  ];

  assert.deepEqual(sortGuilds(guilds), [
    guilds[5],
    guilds[2],
    guilds[4],
    guilds[1],
    guilds[3],
    guilds[6],
    guilds[0],
  ]);
  assert.equal(guilds[0].name, "zulu");
});

test("handles an empty server list", () => {
  assert.deepEqual(sortGuilds([]), []);
});
