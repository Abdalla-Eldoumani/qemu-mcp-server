#!/usr/bin/env node

// Entry point for qemu-mcp-server.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { VmManager } from "./vm-manager.js";
import { registerAllTools } from "./tools/index.js";
import { registerAllResources } from "./resources/index.js";
import { getConfig } from "./config/index.js";
import { createTransport } from "./transport/index.js";
import { setLevel } from "./utils/logger.js";
import { stripToolSchemaDialect } from "./utils/schema-dialect.js";
import { VERSION } from "./utils/version.js";
import * as logger from "./utils/logger.js";

// Boot the server, register tools and resources, connect transport.
async function main(): Promise<void> {
  const config = getConfig();
  setLevel(config.logLevel);

  logger.info("Starting qemu-mcp-server", { transport: config.transport });

  const vmManager = new VmManager();
  await vmManager.init();

  const server = new McpServer({
    name: "qemu-mcp-server",
    version: VERSION,
  });

  registerAllTools(server, vmManager);
  stripToolSchemaDialect(server);
  registerAllResources(server, vmManager);

  // However this process ends, no VM stays behind.
  process.on("exit", () => vmManager.shutdown());
  const stop = () => {
    logger.info("Shutting down");
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", stop);
  // A client that closes its end is done, whether or not it sends a signal as well.
  if (config.transport === "stdio") process.stdin.on("end", stop);

  const { transport } = createTransport();
  await server.connect(transport);

  if (config.transport === "http") {
    logger.info("MCP server running on HTTP", { port: config.httpPort });
  } else {
    logger.info("MCP server running on stdio");
  }
}

main().catch((err) => {
  logger.error("Fatal error", { error: (err as Error).message, stack: (err as Error).stack });
  process.exit(1);
});
