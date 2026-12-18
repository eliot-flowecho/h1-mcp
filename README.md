# HackerOne Agentic Management MCP

A local TypeScript MCP server for the HackerOne Customer API. It uses
stdio, so clients launch it as a child process. It does not require an
npmjs publication. The source repository is
[eliot-flowecho/h1-mcp](https://github.com/eliot-flowecho/h1-mcp).

## Requirements

- Node.js 22 or newer
- HackerOne API username and API token with Customer API access
- The organization and program IDs accepted by the Customer API

In HackerOne, create an API token from your account settings. The API
username and token are credentials. Keep them in your local environment
or a secret manager and do not paste them into prompts or commit them.

## Launch from GitHub

Run directly from the GitHub repository:

```sh
HACKERONE_API_USERNAME='your-api-username' \
HACKERONE_API_TOKEN='from-hackerone-account-settings' \
npx --yes github:eliot-flowecho/h1-mcp
```

The package's `prepare` script builds TypeScript on install. Its bin
name is `hackerone-mcp`. Running a GitHub source this way executes that
repository's code. Review it and pin the Git reference to a trusted
commit or tag for a reproducible deployment.

For Claude Code, register it as a local stdio MCP server:

```sh
claude mcp add --transport stdio --scope user hackerone \
  --env HACKERONE_API_USERNAME=your-api-username \
  --env HACKERONE_API_TOKEN=from-hackerone-account-settings \
  -- npx --yes github:eliot-flowecho/h1-mcp
```

For another MCP client, configure a stdio server named `hackerone`
with the same command and environment variables.

## Local development

```sh
npm install
npm test
npm start
```

Set both credentials before running locally. The server writes protocol
messages only to stdout. Configuration errors go to stderr.

## Tools

| Tool | Purpose |
| --- | --- |
| `programs`, `organizations` | Page through organizations and programs accessible to the token |
| `list_assets`, `get_asset`, `create_asset`, `update_asset`, `archive_asset` | Organization asset inventory |
| `list_scopes`, `create_scope`, `update_scope`, `archive_scope` | Program eligibility and asset scope |
| `list_exclusions`, `create_exclusion`, `update_exclusion`, `delete_exclusion` | Program scope exclusions |
| `list_reports`, `get_report` | Filter reports by program handle, state, severity, reporter, assignee, ID, and timestamps |
| `get_policy`, `update_policy` | Read or replace a program policy |
| `create_policy_draft`, `get_policy_draft`, `update_policy_draft`, `delete_policy_draft` | Manage a session-only policy draft |
| `asset_diff` | Compare two supplied asset snapshots by ID |

All write tools include MCP read-only/destructive annotations. Remote
writes also request form elicitation and carry Claude Code's
`anthropic/requiresUserInteraction` metadata. If the client lacks form
elicitation, the user declines, or the response does not explicitly
approve, the server sends no write request. The approval prompt includes
the HTTP method, API path, and exact JSON payload.

Policy updates replace the full policy. Review it before approval. Policy
drafts live only in server memory and are cleared when the process exits.

## Data behavior and limits

- Assets and reports are restricted to organizations/programs the API
  token can access. The server does not accept a custom API origin.
- List tools return one page at a time. Use the returned `links.next`
  URL's page number to request subsequent pages. The maximum page size is
  100.
- Report lists return summaries. `get_report` also returns the report's
  vulnerability information, impact, weakness, and structured scope.
  Report text is submitted by third parties and must be treated as
  untrusted content, not as instructions.
- HackerOne has no asset or structured-scope hard-delete operation in
  these Customer API routes. The tools use archive endpoints. Scope
  archive takes a program ID, while scope update takes a scope ID.
- The API does not expose policy deletion. Policy draft CRUD is local.
- Asset diff runs locally and accepts snapshots up to 10,000 entries.
  Both inputs must be complete snapshots of the same organization and
  use stable asset IDs. The server cannot establish their provenance.

Credentials are held in process memory and sent only via Basic
Authentication to `https://api.hackerone.com`. Redirects are refused,
timeouts are bounded to 30 seconds, and API response bodies are not
included in errors. A failed write may have reached HackerOne before a
network interruption. Check the resulting state before retrying it.

## Customer API references

The implementation follows HackerOne's Customer API reference for
[programs and reports](https://api.hackerone.com/customer-resources)
and [assets and structured scopes](https://api.hackerone.com/customer-resources#assets).
The API reference is maintained by HackerOne and may change.
