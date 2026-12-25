#!/usr/bin/env node

// Entry point for qemu-mcp-server.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VmManager } from "./vm-manager.js";
import { registerAllTools } from "./tools/index.js";
import { registerAllResources } from "./resources/index.js";
import { getConfig } from "./config/index.js";
import { serveHttp } from "./http.js";
import { setLevel } from "./utils/logger.js";
import { stripToolSchemaDialect } from "./utils/schema-dialect.js";
import { VERSION } from "./utils/version.js";
import * as logger from "./utils/logger.js";

// Boot the server and connect the configured transport.
async function main(): Promise<void> {
  const config = getConfig();
  setLevel(config.logLevel);

  logger.info("Starting qemu-mcp-server", { version: VERSION, transport: config.transport });

  const vmManager = new VmManager();
  await vmManager.init();

  const createServer = (): McpServer => {
    const server = new McpServer({ name: "qemu-mcp-server", version: VERSION });
    registerAllTools(server, vmManager);
    stripToolSchemaDialect(server);
    registerAllResources(server, vmManager);
    return server;
  };

  // However this process ends, no VM stays behind.
  process.on("exit", () => vmManager.shutdown());
  const stop = () => {
    logger.info("Shutting down");
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", stop);

  if (config.transport === "http") {
    await serveHttp(createServer, config);
    logger.info("MCP server running on HTTP", { host: config.httpHost, port: config.httpPort });
  } else {
    // A client that closes its end is done, whether or not it sends a signal as well.
    process.stdin.on("end", stop);
    await createServer().connect(new StdioServerTransport());
    logger.info("MCP server running on stdio");
  }
}

main().catch((err) => {
  logger.error("Fatal error", { error: (err as Error).message });
  process.exit(1);
});
