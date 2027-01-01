import { getForm } from "../requests/forms/getForm.js";
import { listForms } from "../requests/forms/listForms.js";

export const TALLY_API_KEY_INSTRUCTIONS = [
    "**Create or retrieve your Tally API key:**",
    "1. Go to https://tally.so/settings.",
    "2. Sign in.",
    "3. Click **API keys** at the top.",
    "4. Create a new API key.",
    "5. Copy it before it disappears.",
].join("\n");

export async function verifyTallyApiKey(apiKey: string): Promise<void> {
    await listForms(apiKey, { limit: 1 });
}

export async function fetchTallyFormDetails(
    apiKey: string,
    formId: string,
): Promise<{ id: string; name: string }> {
    const form: unknown = await getForm(apiKey, formId);
    const { id, name } = (form ?? {}) as { id?: unknown; name?: unknown };
    if (id !== formId || typeof name !== "string") {
        throw new Error("Tally API returned an invalid form record");
    }

    return { id: formId, name };
}
