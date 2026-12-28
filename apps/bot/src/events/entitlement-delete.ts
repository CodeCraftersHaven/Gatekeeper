import { EventType, Service, eventModule } from "@sern/handler";
import { Events } from "discord.js";
import { syncDiscordEntitlement } from "#utils";

export default eventModule({
    name: Events.EntitlementDelete,
    type: EventType.Discord,
    execute: (entitlement) =>
        syncDiscordEntitlement(Service("@sern/client"), Service("prisma"), entitlement, false),
});
