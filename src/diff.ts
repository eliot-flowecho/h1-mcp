import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ToolError } from "./api.js";

const row = z.object({
  id: z.string().min(1),
  attributes: z.record(z.string(), z.json()),
});
export const snapshot = z.array(row).max(10000);
type Rows = z.infer<typeof snapshot>;

function index(rows: Rows) {
  const result = new Map(rows.map(({ id, attributes }) => [id, attributes]));
  if (result.size !== rows.length) throw new ToolError("Duplicate asset ID in snapshot.");
  return result;
}

export function diff(before: Rows, after: Rows) {
  const previous = index(before);
  const current = index(after);
  const changed = [];
  for (const [id, attributes] of current) {
    const old = previous.get(id);
    if (!old) continue;
    const keys = new Set([...Object.keys(old), ...Object.keys(attributes)]);
    const fields = [...keys].filter(key =>
      !isDeepStrictEqual(Object.hasOwn(old, key) ? old[key] : undefined,
        Object.hasOwn(attributes, key) ? attributes[key] : undefined));
    if (fields.length) changed.push({ id, fields, before: old, after: attributes });
  }
  return {
    added: after.filter(row => !previous.has(row.id)),
    removed: before.filter(row => !current.has(row.id)),
    changed,
  };
}
