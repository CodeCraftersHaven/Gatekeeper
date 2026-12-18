export async function handleKickEvent(
    eventType: string,
    eventVersion: string,
    payload: unknown
): Promise<void> {
    switch (eventType) {
        case "livestream.status.updated":
        case "channel.followed":
        case "channel.subscription.new":
        case "channel.subscription.renewal":
        case "channel.subscription.gifts":
            console.log(`[KickEvents] Received ${eventType} (v${eventVersion || "1"})`);
            // Hook into Discord alerts or channel greetings here
            void payload;
            break;

        default:
            console.log(`[KickEvents] Unhandled event type: ${eventType}`);
            break;
    }
}
