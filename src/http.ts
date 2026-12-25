// Serve MCP over HTTP, one POST per message.
import { createHash, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { ServerConfig } from "./config/schema.js";
import * as logger from "./utils/logger.js";

const MAX_BODY_BYTES = 1_048_576;

const THIS_COMPUTER = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// Compares hashes, so the time it takes says nothing about how much of a guess was right.
function sameText(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

// The status and reason to turn a request away with, or null to let it in.
function refuse(req: http.IncomingMessage, token?: string): [number, string] | null {
  const { host = "", origin, authorization = "" } = req.headers;

  // Any web page can send requests to localhost. The browser says which page it was in Origin, and a
  // page whose own name points at 127.0.0.1 still shows that name in Host.
  if (origin && origin.replace(/^https?:\/\//, "") !== host) {
    return [403, "Requests from other sites aren't allowed."];
  }
  if (token) {
    if (!sameText(authorization, `Bearer ${token}`)) return [401, "Wrong or missing token."];
  } else if (!THIS_COMPUTER.test(host)) {
    return [403, "Without a token this server only answers to localhost."];
  }

  if (req.url?.split("?")[0] !== "/mcp") return [404, "Not found. Use POST /mcp for MCP requests."];
  if (req.method !== "POST") return [405, "Use POST."];
  return null;
}

// Listen for requests, and answer each one with a server and transport of its own.
export async function serveHttp(
  createServer: () => McpServer,
  { httpHost, httpPort, httpToken }: Pick<ServerConfig, "httpHost" | "httpPort" | "httpToken">,
): Promise<http.Server> {
  const httpServer = http.createServer(async (req, res) => {
    const refusal = refuse(req, httpToken);
    if (refusal) {
      const [status, reason] = refusal;
      res.writeHead(status, {
        "Content-Type": "text/plain",
        ...(status === 401 && { "WWW-Authenticate": "Bearer" }),
        ...(status === 405 && { Allow: "POST" }),
      });
      res.end(reason);
      return;
    }

    try {
      const server = createServer();
      res.on("close", () => void server.close());
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        maxRequestBodySize: MAX_BODY_BYTES,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      logger.error("HTTP transport error", { error: (err as Error).message });
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Internal server error");
      }
    }
  });

  httpServer.listen(httpPort, httpHost);
  await once(httpServer, "listening");
  return httpServer;
}
