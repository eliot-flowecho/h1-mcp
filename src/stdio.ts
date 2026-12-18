#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { hackerOne } from "./api.js";

const { HACKERONE_API_USERNAME: username, HACKERONE_API_TOKEN: token } = process.env;
if (!username?.trim() || username.includes(":") || !token?.trim()) {
  console.error("Set HACKERONE_API_USERNAME and HACKERONE_API_TOKEN for the Customer API.");
  process.exit(1);
}
await createServer(hackerOne(username, token)).connect(new StdioServerTransport());
