// Writes every Tally API response as plain TypeScript interfaces.
import { writeFile } from "node:fs/promises";

const SPEC_URL = "https://developers.tally.so/api-reference/openapi.json";
const OUTPUT = new URL("../packages/tally/src/responses.ts", import.meta.url);

const spec = await (await fetch(SPEC_URL)).json();
const schemas = spec.components.schemas;

const componentNames = { Form: "TallyFormSummary" };
// The spec lists no required properties for these, but Tally returns all of them.
const completeComponents = new Set(["Question", "QuestionField", "User"]);
// Properties Tally leaves out in some responses.
const sometimesAbsent = new Set(["formattedAnswer", "hasTranslations", "payments", "subscriptionPlan"]);

const responses = {
    "get /users/me": "TallyUserInfo",
    "get /forms": "TallyFormList",
    "post /forms": "TallyCreatedForm",
    "get /forms/{formId}": "TallyForm",
    "patch /forms/{formId}": "TallyUpdatedForm",
    "get /forms/{formId}/questions": "TallyQuestionList",
    "patch /forms/{formId}/questions/{questionId}": "TallyUpdatedQuestion",
    "get /forms/{formId}/blocks": "TallyBlocks",
    "patch /forms/{formId}/blocks": "TallyUpdatedBlocks",
    "get /forms/{formId}/submissions": "TallySubmissionList",
    "get /forms/{formId}/submissions/{submissionId}": "TallySubmissionDetail",
    "get /forms/{formId}/analytics/metrics": "TallyMetrics",
    "get /forms/{formId}/analytics/visits": "TallyVisits",
    "get /forms/{formId}/analytics/submissions": "TallySubmissionCounts",
    "get /forms/{formId}/analytics/dimensions": "TallyDimensions",
    "get /forms/{formId}/analytics/drop-off": "TallyDropOff",
    "get /workspaces": "TallyWorkspaceList",
    "post /workspaces": "TallyCreatedWorkspace",
    "get /workspaces/{workspaceId}": "TallyWorkspace",
    "get /workspaces/{workspaceId}/folders": "TallyFolderList",
    "post /workspaces/{workspaceId}/folders": "TallyCreatedFolder",
    "get /organizations/{organizationId}/users": "TallyOrganizationUsers",
    "get /organizations/{organizationId}/invites": "TallyInviteList",
    "get /webhooks": "TallyWebhookList",
    "post /webhooks": "TallyCreatedWebhook",
    "get /webhooks/{webhookId}/events": "TallyWebhookEventList",
};

// Readable names for objects nested inside a response.
const nestedNames = {
    "TallySubmissionList.submissions": "TallySubmission",
    "TallySubmission.responses": "TallyResponse",
    "TallySubmissionDetail.submission": "TallyDetailedSubmission",
    "TallyDetailedSubmission.responses": "TallyResponse",
    "TallyWebhookList.webhooks": "TallyWebhook",
    "TallyWebhookEventList.events": "TallyWebhookEvent",
    "TallyDropOff.data": "TallyDropOffBlock",
    "TallyInviteList": "TallyInvite",
    "TallyWorkspace.invites": "TallyWorkspaceInvite",
};

const declarations = new Map();

const pascal = (text) => text.replace(/(^|[^A-Za-z0-9])([A-Za-z0-9])/g, (_, __, c) => c.toUpperCase());
const singular = (text) => text.replace(/ies$/, "y").replace(/s$/, "");
const key = (name) => /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
const doc = (text, indent = "") => text
    ? `${indent}/** ${text.replace(/\*\//g, "* /").replace(/\s+/g, " ").trim()} */\n`
    : "";

function component(ref) {
    const source = ref.split("/").pop();
    const name = componentNames[source] ?? `Tally${source}`;
    const schema = schemas[source];
    // Plain strings and numbers read better inline than behind an alias.
    if (!schema.enum && ["string", "number", "integer", "boolean"].includes(schema.type)) {
        return typeOf(schema, name, false);
    }
    declare(name, schema, completeComponents.has(source));
    return name;
}

function declare(name, schema, complete) {
    if (declarations.has(name)) return;
    declarations.set(name, "");
    const parts = schema.allOf ?? [];
    const merged = schema.properties || parts.some((part) => part.properties);
    if (merged) {
        const bases = parts.filter((part) => part.$ref).map((part) => component(part.$ref));
        const own = [schema, ...parts.filter((part) => !part.$ref)];
        const properties = Object.assign({}, ...own.map((part) => part.properties));
        const required = own.flatMap((part) => part.required ?? []);
        const fields = Object.entries(properties).map(([property, value]) => {
            const optional = complete ? sometimesAbsent.has(property) : !required.includes(property);
            // `/users/me` is the one response that always carries the plan.
            if (name === "TallyUserInfo" && property === "subscriptionPlan") {
                return "    subscriptionPlan: TallyPlan;";
            }
            const path = `${name}.${property}`;
            const type = typeOf(value, nestedNames[path] ?? name + pascal(property), complete, path);
            return `${doc(value.description, "    ")}    ${key(property)}${optional ? "?" : ""}: ${type};`;
        });
        const heritage = bases.length ? ` extends ${bases.join(", ")}` : "";
        declarations.set(
            name,
            `${doc(schema.description)}export interface ${name}${heritage} {\n${fields.join("\n")}\n}`,
        );
        return;
    }
    declarations.set(name, `${doc(schema.description)}export type ${name} = ${typeOf(schema, `${name}Value`, complete)};`);
}

function typeOf(schema, name, complete, path) {
    const nullable = (type) => schema.nullable && type !== "unknown" && !type.split(" | ").includes("null")
        ? `${type} | null`
        : type;
    if (schema.$ref) return nullable(component(schema.$ref));
    if (schema.enum) return nullable(schema.enum.map((value) => JSON.stringify(value)).join(" | "));
    if (schema.const !== undefined) return JSON.stringify(schema.const);
    const union = schema.oneOf ?? schema.anyOf;
    if (union) {
        const types = union.map((option, index) => typeOf(option, `${name}${index + 1}`, complete));
        return nullable([...new Set(types)].join(" | "));
    }
    if (schema.allOf?.length === 1) return nullable(typeOf(schema.allOf[0], name, complete, path));
    if (schema.type === "array") {
        const itemName = (path && nestedNames[path]) ?? nestedNames[name] ?? singular(name);
        const item = typeOf(schema.items ?? {}, itemName, complete);
        return nullable(item.includes(" | ") ? `Array<${item}>` : `${item}[]`);
    }
    if (schema.properties || schema.allOf) {
        declare(name, schema, complete);
        return nullable(name);
    }
    if (schema.type === "object") {
        const values = typeof schema.additionalProperties === "object"
            ? typeOf(schema.additionalProperties, singular(name), complete)
            : "unknown";
        return nullable(`Record<string, ${values}>`);
    }
    if (schema.type === "integer" || schema.type === "number") return nullable("number");
    if (schema.type === "string" || schema.type === "boolean") return nullable(schema.type);
    return "unknown";
}

const reference = [];
for (const [operation, name] of Object.entries(responses)) {
    const [method, path] = operation.split(" ");
    const results = spec.paths[path]?.[method]?.responses;
    const schema = (results?.["200"] ?? results?.["201"])?.content?.["application/json"]?.schema;
    if (!schema) throw new Error(`Tally no longer describes a response for ${operation}`);
    reference.push([`${method.toUpperCase()} ${path}`, name]);
    if (schema.$ref) {
        const target = component(schema.$ref);
        if (target !== name) declarations.set(name, `export type ${name} = ${target};`);
    } else if (schema.type === "array") {
        declarations.set(name, `export type ${name} = ${typeOf(schema, name, true)};`);
    } else if (schema.nullable) {
        declare(`${name}Report`, { ...schema, nullable: false }, true);
        declarations.set(name, `export type ${name} = ${name}Report | null;`);
    } else {
        declare(name, schema, true);
    }
}

const width = Math.max(...reference.map(([operation]) => operation.length));
const header = [
    "/**",
    " * Every Tally API response, written out in full.",
    " *",
    " * Generated by `npm run tally:types`. Do not edit by hand.",
    " *",
    ...reference.map(([operation, name]) => ` * ${operation.padEnd(width)}  ${name}`),
    " */",
    'export type TallyPlan = "FREE" | "PRO" | "BUSINESS";',
].join("\n");

await writeFile(OUTPUT, `${header}\n\n${[...declarations.values()].filter(Boolean).join("\n\n")}\n`);
