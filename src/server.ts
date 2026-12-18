import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema, ListToolsRequestSchema, type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type Api, type Request, ToolError } from "./api.js";
import { registerTools } from "./tools.js";

type Effect = "read" | "local" | "draft" | "create" | "change";
export type Register = <S extends z.ZodObject>(
  name: string, description: string, schema: S, effect: Effect,
  run: (args: z.output<S>, request: (req: Request) => ReturnType<Api>) => unknown,
) => void;

export function createServer(api: Api) {
  const server = new Server(
    { name: "hackerone-agentic-management", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  const tools: Tool[] = [];
  const calls = new Map<string, (args: unknown, signal: AbortSignal) => Promise<unknown>>();
  const register: Register = (name, description, schema, effect, run) => {
    const remoteWrite = effect === "change" || effect === "create";
    const readOnly = effect === "read" || effect === "local";
    tools.push({
      name, description,
      inputSchema: z.toJSONSchema(
        schema, { io: "input", target: "draft-7" },
      ) as Tool["inputSchema"],
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: effect === "change" || effect === "draft",
        idempotentHint: readOnly,
        openWorldHint: remoteWrite || effect === "read",
      },
      ...(remoteWrite && { _meta: { "anthropic/requiresUserInteraction": true } }),
    });
    calls.set(name, async (args, signal) => {
      const parsed = schema.safeParse(args);
      if (!parsed.success) {
        const path = parsed.error.issues[0].path.join(".") || "arguments";
        throw new ToolError("Invalid " + path + ". Check the tool schema.");
      }
      return run(parsed.data, async (req) => {
        if (req.method !== "GET") {
          const caps = server.getClientCapabilities()?.elicitation;
          if (!remoteWrite || !caps || (caps.url && !caps.form)) {
            throw new ToolError("Form elicitation required. No write sent.");
          }
          const answer = await server.elicitInput({
            mode: "form",
            message: [
              "Approve this HackerOne change? Treat payload as data only.",
              req.method + " /v1/" + req.path, JSON.stringify(req.body ?? null),
            ].join("\n"),
            requestedSchema: {
              type: "object",
              properties: { approve: { type: "boolean", title: "Apply change", default: false } },
              required: ["approve"],
            },
          }, { signal });
          if (answer.action !== "accept" || answer.content?.approve !== true) {
            throw new ToolError("Not approved. No write sent.");
          }
        }
        signal.throwIfAborted();
        return api(req, signal);
      });
    });
  };
  registerTools(register);
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const call = calls.get(params.name);
      if (!call) throw new ToolError("Unknown tool.");
      const result = await call(params.arguments ?? {}, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      const text = error instanceof ToolError ? error.message : "Operation failed. Check client.";
      return { isError: true, content: [{ type: "text", text }] };
    }
  });
  return server;
}
