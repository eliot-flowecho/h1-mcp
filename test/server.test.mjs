import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { createServer } from "../dist/server.js";
import { hackerOne } from "../dist/api.js";

async function setup(t, approve, reply = () => Response.json({ data: [] })) {
  const requests = [];
  const prompts = [];
  const api = hackerOne("fixture", "dummy", async (url, init) => {
    requests.push({ url: new URL(url), ...init, body: init.body && JSON.parse(init.body) });
    return reply();
  });
  const server = createServer(api);
  const client = new Client({ name: "test", version: "1" }, {
    capabilities: approve ? { elicitation: { form: {} } } : {},
  });
  if (approve) client.setRequestHandler(ElicitRequestSchema, async request => {
    prompts.push(request.params.message);
    return approve();
  });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  await client.connect(local);
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  return { client, requests, prompts, call };
}

const asset = { organization_id: 1, asset_id: 2 };
const program = { program_id: 3 };
const scoped = { ...asset, ...program };
const attributes = { category: "Example", details: "Fixture" };
const allow = () => ({ action: "accept", content: { approve: true } });
const writes = [
  ["create_asset", { organization_id: 1,
    attributes: { asset_type: "domain", identifier: "example.invalid" } }],
  ["update_asset", { ...asset, attributes: { reference: "sample" } }],
  ["archive_asset", asset],
  ["create_scope", { ...scoped, eligible_for_submission: true,
    eligible_for_bounty: false, notify: false }],
  ["update_scope", { ...asset, scope_id: 4, attributes: { instruction: "test" }, notify: true }],
  ["archive_scope", scoped],
  ["update_policy", { ...program, policy: "Draft" }],
  ["create_exclusion", { ...program, attributes }],
  ["update_exclusion", { ...program, exclusion_id: 5, attributes }],
  ["delete_exclusion", { ...program, exclusion_id: 5 }],
];

test("remote writes require interaction and use Customer API contracts", async t => {
  const { client, requests, prompts, call } = await setup(t, allow);
  const { tools } = await client.listTools();
  for (const [name, args] of writes) {
    const tool = tools.find(entry => entry.name === name);
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.equal(tool._meta["anthropic/requiresUserInteraction"], true);
    const result = await call(name, args);
    assert.ok(!result.isError, name + JSON.stringify(result.content));
    assert.equal(prompts.length, requests.length);
    assert.ok(prompts.at(-1).includes(requests.at(-1).url.pathname));
  }
  assert.equal(requests.length, writes.length);
  assert.deepEqual(requests[2].body.data, [{ id: 2, type: "asset" }]);
  assert.equal(requests[3].body.data.attributes.notify_subscribers_on_changes, false);
  assert.equal(requests[4].body.data.attributes.notify_subscribers_of_changes, true);
  assert.equal(requests[4].url.pathname, "/v1/organizations/1/assets/2/scopes/4");
  assert.deepEqual(requests[5].body.data, [{ id: 3, type: "program" }]);
  assert.equal(requests[6].method, "PUT");
  assert.equal(requests[6].body.data.type, "program-policy");
  assert.equal(requests[9].method, "DELETE");
});

test("missing, cancelled, declined or unchecked approval never sends a write", async t => {
  for (const answer of [undefined, () => ({ action: "cancel" }), () => ({ action: "decline" }),
    () => ({ action: "accept", content: { approve: false } })]) {
    const { call, requests } = await setup(t, answer);
    assert.equal((await call("archive_asset", asset)).isError, true);
    assert.equal(requests.length, 0);
  }
});

test("local drafts and asset changes stay offline", async t => {
  const { call, requests } = await setup(t);
  for (const verb of ["create", "update", "get", "delete"]) {
    const args = ["create", "update"].includes(verb) ? { ...program, policy: verb } : program;
    assert.ok(!(await call(verb + "_policy_draft", args)).isError);
  }
  assert.ok((await call("get_policy_draft", program)).isError);
  const row = (id, reference) => ({ id, attributes: { reference } });
  const before = [row("1", null), row("2", "old")];
  const after = [row("2", "new"), row("3", null)];
  const result = await call("asset_diff", { before, after });
  const changes = JSON.parse(result.content[0].text);
  assert.deepEqual(changes.added, [after[1]]);
  assert.deepEqual(changes.removed, [before[0]]);
  assert.deepEqual(changes.changed[0].fields, ["reference"]);
  assert.ok((await call("asset_diff", { before: before.concat(before), after })).isError);
  assert.equal(requests.length, 0);
});

test("report projection, pagination and error redaction", async t => {
  const { call, requests } = await setup(t, undefined, () => Response.json({
    data: [{ id: "1", attributes: { state: "new", vulnerability_information: "private" } }],
  }));
  const result = await call("list_reports", {
    handle: "demo", page: 2, report_id: 41,
    reporter: "researcher", created_after: "2026-01-01T00:00:00Z",
  });
  assert.equal(requests[0].url.searchParams.get("filter[program][]"), "demo");
  assert.equal(requests[0].url.searchParams.get("filter[id][]"), "41");
  assert.equal(requests[0].url.searchParams.get("filter[reporter]"), "researcher");
  assert.equal(requests[0].url.searchParams.get("filter[created_at__gt]"),
    "2026-01-01T00:00:00Z");
  assert.equal(requests[0].url.searchParams.get("page[number]"), "2");
  assert.equal(requests[0].redirect, "error");
  assert.doesNotMatch(result.content[0].text, /private/);

  const detail = await setup(t, undefined, () => Response.json({ data: {
    id: "42", attributes: {
      state: "triaged", vulnerability_information: "fixture report",
      impact: "fixture impact", steps_to_reproduce: "private detail",
    }, relationships: {},
  } }));
  const report = await detail.call("get_report", { report_id: 42 });
  assert.match(report.content[0].text, /fixture report/);
  assert.match(report.content[0].text, /fixture impact/);
  assert.doesNotMatch(report.content[0].text, /private detail/);
  const denied = await setup(t, undefined, () => new Response("private", { status: 403 }));
  const error = await denied.call("get_asset", asset);
  assert.match(error.content[0].text, /403/);
  assert.doesNotMatch(error.content[0].text, /private/);
});
