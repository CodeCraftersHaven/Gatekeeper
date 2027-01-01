import { commandModule, CommandType } from "@sern/handler";
import { updateTallyPanel } from "#utils";

export default commandModule({
    type: CommandType.StringSelect,
    name: "tally-panel",
    async execute(ctx, { params }) {
        const value = ctx.values[0];
        if (!ctx.inCachedGuild() || !value) return;
        const [, , control, category] = params?.split("/") ?? [];
        return updateTallyPanel(ctx, params, control === "action"
            ? { type: "action", category: category ?? "", action: value }
            : { type: "answer", value });
    },
});
