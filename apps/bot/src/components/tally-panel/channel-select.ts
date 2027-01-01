import { commandModule, CommandType } from "@sern/handler";
import { updateTallyPanel } from "#utils";

export default commandModule({
    type: CommandType.ChannelSelect,
    name: "tally-panel",
    async execute(ctx, { params }) {
        const value = ctx.values[0];
        if (!ctx.inCachedGuild() || !value) return;
        return updateTallyPanel(ctx, params, { type: "answer", value });
    },
});
