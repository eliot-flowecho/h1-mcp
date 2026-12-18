import { z } from "zod";

export class ToolError extends Error {}

export type Request = {
  method: "GET" | "PUT" | "POST" | "DELETE";
  path: string;
  body?: object;
};

const resource = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

const envelope = z.object({
  data: z.union([resource, z.array(resource), z.null()]),
  links: z.object({ next: z.string().nullish() }).passthrough().nullish(),
}).passthrough();

export type Api = ReturnType<typeof hackerOne>;

export function hackerOne(username: string, token: string, send = fetch) {
  const authorization = "Basic " + Buffer.from(username + ":" + token).toString("base64");
  return async ({ method, path, body }: Request, signal: AbortSignal) => {
    const uncertain = method === "GET" ? "" : " Verify remote state before retrying.";
    try {
      const response = await send("https://api.hackerone.com/v1/" + path, {
        method,
        headers: { authorization, Accept: "application/json", "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        body: body && JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        const hint = response.status === 429 ? " Wait for rate limit reset."
          : [401, 403].includes(response.status) ? " Check API credentials and permissions."
          : " Check resource IDs and input.";
        throw new ToolError("HackerOne HTTP " + response.status + hint + uncertain);
      }
      const text = await response.text();
      if (!text && method !== "GET") return { data: null, links: null };
      return envelope.parse(JSON.parse(text));
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError("HackerOne request failed or response was invalid." + uncertain);
    }
  };
}
