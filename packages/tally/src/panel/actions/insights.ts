import { TALLY_PERIODS } from "../../helpers/insights.js";
import { getTallyReport } from "../../services/insights.js";
import type { TallyPeriod } from "../../types.js";
import { done, pick, pickForm, type TallyAction, type TallyCategory } from "../steps.js";

function reportAction(kind: "analytics" | "dropoff", label: string, description: string): TallyAction {
    return {
        id: kind,
        label,
        description,
        async *run(ctx) {
            const item = yield* pickForm(ctx);
            const period = (yield* pick("Time range", TALLY_PERIODS.map((value) => ({ label: value, value })))) as TallyPeriod;
            return done(await getTallyReport(kind, { apiKey: ctx.apiKey, formName: item.name }, item.id, period));
        },
    };
}

export const insightCategory: TallyCategory = {
    id: "insights",
    name: "Insights",
    description: "Analytics for your forms.",
    pro: true,
    actions: [
        reportAction("analytics", "Analytics", "Visits, completions and visitor breakdowns"),
        reportAction("dropoff", "Drop-off", "Where respondents stop"),
    ],
};
