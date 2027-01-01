import { commandModule, CommandType } from "@sern/handler";
import { showTallyPanelModal, updateTallyPanel } from "#utils";
import type { TallyPanelInput } from "@gatekeeper/tally-api";

export default commandModule({
    type: CommandType.Button,
    name: "tally-panel",
    async execute(ctx, { params }) {
        if (!ctx.inCachedGuild()) return;
        const [, , control, value] = params?.split("/") ?? [];
        if (control === "open") return showTallyPanelModal(ctx, params);

        const inputs: Record<string, TallyPanelInput> = {
            home: { type: "home" },
            page: { type: "page", delta: Number(value) },
            send: { type: "answer", value },
            skip: { type: "answer", value: null },
            yes: { type: "answer", value: true },
            no: { type: "answer", value: false },
        };
        const input = inputs[control ?? ""];
        if (input) return updateTallyPanel(ctx, params, input);
    },
});
