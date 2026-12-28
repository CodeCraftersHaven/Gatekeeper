import { EventType, Service, eventModule } from "@sern/handler";
import { Events } from "discord.js";
import { syncDiscordEntitlement } from "#utils";

export default eventModule({
    name: Events.EntitlementUpdate,
    type: EventType.Discord,
    execute: (_oldEntitlement, entitlement) =>
        syncDiscordEntitlement(
            Service("@sern/client"),
            Service("prisma"),
            entitlement,
            !entitlement.deleted,
        ),
});
