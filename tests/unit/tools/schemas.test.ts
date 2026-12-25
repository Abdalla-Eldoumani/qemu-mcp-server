// The tool list as a client sees it.

import { expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAllTools } from "../../../src/tools/index.js";
import { stripToolSchemaDialect } from "../../../src/utils/schema-dialect.js";
import type { VmManager } from "../../../src/vm-manager.js";

// Stripping it reaches into the SDK, so an SDK update can quietly turn it off.
it("doesn't tie any schema to an old JSON Schema draft", async () => {
  const server = new McpServer({ name: "test-server", version: "0.0.1" });
  registerAllTools(server, {} as VmManager);
  stripToolSchemaDialect(server);

  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const { tools } = await client.listTools();
  expect(tools).toHaveLength(19);
  expect(JSON.stringify(tools)).not.toContain("$schema");
});
