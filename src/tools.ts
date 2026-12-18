import { z } from "zod";
import { ToolError, type Request } from "./api.js";
import { diff, snapshot } from "./diff.js";
import { registerPolicy } from "./policy.js";
import type { Register } from "./server.js";

const id = z.number().int().positive();
const page = { page: id.default(1), size: id.max(100).default(25) };
const org = { organization_id: id };
const asset = { ...org, asset_id: id };
const program = { program_id: id };
const requirement = z.enum(["none", "low", "high"]).optional();
const editable = {
  description: z.string().optional(),
  reference: z.string().optional(),
  max_severity: z.enum(["none", "low", "medium", "high", "critical"]).optional(),
  confidentiality_requirement: requirement,
  integrity_requirement: requirement,
  availability_requirement: requirement,
};
const eligibility = {
  eligible_for_submission: z.boolean(),
  eligible_for_bounty: z.boolean(),
  instruction: z.string().optional(),
};
const exclusion = z.strictObject({
  category: z.string().min(1).max(100),
  details: z.string().min(1).max(300),
});

function assets(args: { organization_id: number }) {
  return `organizations/${args.organization_id}/assets`;
}
function item(args: { organization_id: number; asset_id: number }) {
  return assets(args) + "/" + args.asset_id;
}
function exclusions(args: { program_id: number }) {
  return `programs/${args.program_id}/scope_exclusions`;
}

function list(path: string, args: { page: number; size: number },
  filters: Record<string, string | string[] | undefined> = {}): Request {
  const query = new URLSearchParams({
    "page[number]": String(args.page), "page[size]": String(args.size),
  });
  for (const [key, value] of Object.entries(filters)) {
    if (Array.isArray(value)) {
      for (const entry of value) query.append(`filter[${key}][]`, entry);
    } else if (value !== undefined) query.set(`filter[${key}]`, value);
  }
  return { method: "GET", path: path + "?" + query };
}

export function registerTools(add: Register) {
  for (const name of ["programs", "organizations"]) {
    add("list_" + name, "List my HackerOne " + name, z.strictObject(page), "read",
      (args, send) => send(list("me/" + name, args)));
  }
  add("list_assets", "One organization inventory page.", z.strictObject({
    ...org, ...page, identifier: z.string().optional(), archived: z.boolean().optional(),
  }), "read", (args, send) => send(list(assets(args), args, {
    identifier: args.identifier, archived: args.archived?.toString(),
  })));
  add("get_asset", "Read an organization asset.", z.strictObject(asset), "read",
    (args, send) => send({ method: "GET", path: item(args) }));
  add("asset_diff", "Compare complete same-organization data arrays by ID and attributes.",
    z.strictObject({ before: snapshot, after: snapshot }), "local",
    ({ before, after }) => diff(before, after));
  add("create_asset", "Create an inventory asset.", z.strictObject({
    ...org, attributes: z.strictObject({
      ...editable, asset_type: z.string().min(1), identifier: z.string().min(1),
    }),
  }), "create", (args, send) => send({
    method: "POST", path: assets(args),
    body: { data: { type: "asset", attributes: args.attributes } },
  }));
  add("update_asset", "Modify asset metadata.", z.strictObject({
    ...asset, attributes: z.strictObject(editable).refine(value => Object.keys(value).length > 0),
  }), "change", (args, send) => send({
    method: "PUT", path: item(args),
    body: { data: { type: "asset", attributes: args.attributes } },
  }));
  add("archive_asset", "Archive one inventory asset.", z.strictObject(asset), "change",
    (args, send) => send({
      method: "POST", path: assets(args) + "/archive",
      body: { data: [{ type: "asset", id: args.asset_id }] },
    }));

  add("list_scopes", "List program structured scopes.", z.strictObject({ ...program, ...page }),
    "read", (args, send) => send(list(`programs/${args.program_id}/structured_scopes`, args)));
  add("create_scope", "Add asset to a program. Choose whether to notify subscribers.",
    z.strictObject({ ...asset, ...program, ...eligibility, notify: z.boolean() }), "change",
    ({ organization_id, asset_id, program_id, notify, ...values }, send) => send({
      method: "POST", path: item({ organization_id, asset_id }) + "/scopes",
      body: { data: {
        type: "structured-scope",
        attributes: { ...values, notify_subscribers_on_changes: notify },
        relationships: { programs: { data: [{ type: "program", id: program_id }] } },
      } },
    }));
  add("update_scope", "Change a structured scope by scope ID.",
    z.strictObject({
      ...asset, scope_id: id, notify: z.boolean(),
      attributes: z.strictObject(eligibility).partial().refine(v => Object.keys(v).length > 0),
    }), "change", (args, send) => send({
      method: "PUT", path: item(args) + "/scopes/" + args.scope_id,
      body: { data: {
        type: "structured-scope",
        attributes: { ...args.attributes, notify_subscribers_of_changes: args.notify },
      } },
    }));
  add("archive_scope", "Remove an asset from a program by program ID.",
    z.strictObject({ ...asset, ...program }), "change", (args, send) => send({
      method: "POST", path: item(args) + "/scopes/archive",
      body: { data: [{ type: "program", id: args.program_id }] },
    }));
  add("list_exclusions", "Read scope exclusions.", z.strictObject(program), "read",
    (args, send) => send({ method: "GET", path: exclusions(args) }));
  add("create_exclusion", "Create a scope exclusion.",
    z.strictObject({ ...program, attributes: exclusion }), "change", (args, send) => send({
      method: "POST", path: exclusions(args),
      body: { data: { type: "scope-exclusion", attributes: args.attributes } },
    }));
  add("update_exclusion", "Replace a scope exclusion.",
    z.strictObject({ ...program, exclusion_id: id, attributes: exclusion }), "change",
    (args, send) => send({
      method: "PUT", path: exclusions(args) + "/" + args.exclusion_id,
      body: { data: { type: "scope-exclusion", attributes: args.attributes } },
    }));
  add("delete_exclusion", "Delete a scope exclusion.",
    z.strictObject({ ...program, exclusion_id: id }), "change",
    (args, send) => send({ method: "DELETE", path: exclusions(args) + "/" + args.exclusion_id }));

  add("list_reports", "List report metadata by program handle.", z.strictObject({
    ...page, handle: z.string().min(1), state: z.string().optional(),
    severity: z.string().optional(), report_id: id.optional(),
    reporter: z.string().optional(), assignee: z.string().optional(),
    created_after: z.string().datetime().optional(),
    created_before: z.string().datetime().optional(),
    submitted_after: z.string().datetime().optional(),
    submitted_before: z.string().datetime().optional(),
  }), "read", async (args, send) => {
    const { data, links } = await send(list("reports", args, {
      program: [args.handle], state: args.state && [args.state],
      severity: args.severity && [args.severity],
      id: args.report_id === undefined ? undefined : [String(args.report_id)],
      reporter: args.reporter, assignee: args.assignee,
      created_at__gt: args.created_after, created_at__lt: args.created_before,
      submitted_at__gt: args.submitted_after, submitted_at__lt: args.submitted_before,
    }));
    if (!Array.isArray(data)) throw new ToolError("Expected report list.");
    return { data: data.map(reportSummary), links };
  });
  add("get_report", "Read report status and timestamps by ID.",
    z.strictObject({ report_id: id }), "read", async (args, send) => {
      const { data } = await send({ method: "GET", path: "reports/" + args.report_id });
      if (!data || Array.isArray(data)) throw new ToolError("Expected a report.");
      return reportDetails(data);
    });
  registerPolicy(add);
}

function reportSummary(row: { id?: string | number; attributes?: Record<string, unknown> }) {
  const {
    title, state, created_at, submitted_at, triaged_at, closed_at,
    disclosed_at, last_activity_at, cve_ids,
  } = row.attributes ?? {};
  return {
    id: row.id, title, state, created_at, submitted_at, triaged_at,
    closed_at, disclosed_at, last_activity_at, cve_ids,
  };
}

function reportDetails(row: {
  id?: string | number;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, unknown>;
}) {
  const attributes = row.attributes ?? {};
  const {
    title, state, created_at, submitted_at, triaged_at, closed_at,
    disclosed_at, last_activity_at, cve_ids, source,
    vulnerability_information, impact, issue_tracker_reference_url,
  } = attributes;
  const relationships = row.relationships ?? {};
  const weakness = relationships.weakness as {
    data?: { id?: string; attributes?: Record<string, unknown> } | null;
  } | undefined;
  const scope = relationships.structured_scope as {
    data?: { id?: string; attributes?: Record<string, unknown> } | null;
  } | undefined;
  return {
    id: row.id, title, state, created_at, submitted_at, triaged_at,
    closed_at, disclosed_at, last_activity_at, cve_ids, source,
    vulnerability_information, impact, issue_tracker_reference_url,
    weakness: weakness?.data && {
      id: weakness.data.id, ...weakness.data.attributes,
    },
    structured_scope: scope?.data && {
      id: scope.data.id, ...scope.data.attributes,
    },
  };
}
