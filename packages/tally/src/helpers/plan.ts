import { getMe } from "../requests/users/getMe.js";
import type { TallyPlan } from "../types.js";

export async function fetchTallyPlan(apiKey: string): Promise<TallyPlan> {
    const plan = ((await getMe(apiKey)) as { subscriptionPlan?: unknown }).subscriptionPlan;
    return plan === "PRO" || plan === "BUSINESS" ? plan : "FREE";
}
