import { z } from "zod";
import { ToolError } from "./api.js";
import type { Register } from "./server.js";

const program = z.strictObject({ program_id: z.number().int().positive() });
const edit = program.extend({ policy: z.string().regex(/\S/) });

export function registerPolicy(add: Register) {
  add("get_policy", "Read the current program policy.", program, "read",
    async ({ program_id }, send) => {
      const { data } = await send({ method: "GET", path: "programs/" + program_id });
      const policy = data && !Array.isArray(data) ? data.attributes?.policy : undefined;
      if (typeof policy !== "string") throw new ToolError("Program response omitted policy.");
      return { program_id, policy };
    });
  add("update_policy", "Replace the entire remote policy with supplied Markdown.", edit,
    "change", ({ program_id, policy }, send) => send({
      method: "PUT", path: `programs/${program_id}/policy`,
      body: { data: { type: "program-policy", attributes: { policy } } },
    }));

  const drafts = new Map<number, string>();
  add("create_policy_draft", "Create a session-only draft.", edit, "draft",
    ({ program_id, policy }) => {
      if (drafts.has(program_id)) throw new ToolError("Draft exists. Use update_policy_draft.");
      drafts.set(program_id, policy);
      return { program_id, policy };
    });
  function read(programId: number) {
    const policy = drafts.get(programId);
    if (policy === undefined) throw new ToolError("No draft in this session.");
    return policy;
  }
  add("get_policy_draft", "Read a session-only draft.", program, "local",
    ({ program_id }) => ({ program_id, policy: read(program_id) }));
  add("update_policy_draft", "Edit a session-only draft.", edit, "draft",
    ({ program_id, policy }) => {
      read(program_id);
      drafts.set(program_id, policy);
      return { program_id, policy };
    });
  add("delete_policy_draft", "Discard the session draft only.", program, "draft",
    ({ program_id }) => {
      read(program_id);
      return { deleted: drafts.delete(program_id) };
    });
}
