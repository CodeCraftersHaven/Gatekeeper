import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    openTallyPanelReply,
    readTallyPanelModal,
    TALLY_PANEL_UNAVAILABLE,
    updateTallyPanel,
} from "#utils";

export default commandModule({
    type: CommandType.Modal,
    name: "tally-panel",
    async execute(ctx, { params }) {
        if (!ctx.inCachedGuild()) return;
        // Without params this is the key prompt from `/tally`.
        if (!params) return openTallyPanelReply(ctx, ctx.fields.getTextInputValue("api-key"));

        const value = readTallyPanelModal(ctx, params);
        if (!value || !ctx.isFromMessage()) {
            return ctx.reply({ content: TALLY_PANEL_UNAVAILABLE, flags: MessageFlags.Ephemeral });
        }
        return updateTallyPanel(ctx, params, { type: "answer", value });
    },
});
