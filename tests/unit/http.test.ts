// Tests for who the HTTP server lets in, on a real socket.

import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { serveHttp } from "../../src/http.js";

const TOKEN = "correct horse battery";

let running: http.Server | undefined;
afterEach(() => running?.close());

async function start(httpToken?: string): Promise<number> {
  const createServer = () => {
    const server = new McpServer({ name: "test-server", version: "0.0.1" });
    server.tool("ping", async () => ({ content: [{ type: "text", text: "pong" }] }));
    return server;
  };
  running = await serveHttp(createServer, { httpHost: "127.0.0.1", httpPort: 0, httpToken });
  return (running.address() as AddressInfo).port;
}

const LIST = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

function send(port: number, headers: http.OutgoingHttpHeaders = {}, body = LIST, method = "POST") {
  return new Promise<{ status?: number; text: string }>((resolve, reject) => {
    const req = http.request(
      {
        port,
        host: "127.0.0.1",
        path: "/mcp",
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...headers,
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on("error", reject);
    // Written before end(), so it goes out in chunks with no Content-Length.
    req.write(body);
    req.end();
  });
}

describe("serveHttp", () => {
  it("serves one client after another", async () => {
    const url = new URL(`http://localhost:${await start()}/mcp`);

    for (const name of ["first", "second"]) {
      const client = new Client({ name, version: "0.0.1" });
      await client.connect(new StreamableHTTPClientTransport(url));
      expect(await client.callTool({ name: "ping" })).toMatchObject({ content: [{ text: "pong" }] });
      await client.close();
    }
  });

  it("refuses a request that a web page sent", async () => {
    const port = await start();
    expect((await send(port)).status).toBe(200);
    expect((await send(port, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await send(port, { Origin: "http://localhost:8080" })).status).toBe(403);
    expect((await send(port, { Origin: "null" })).status).toBe(403);
  });

  it("refuses a name that was pointed at this computer", async () => {
    const port = await start();
    expect((await send(port, { Host: `localhost:${port}` })).status).toBe(200);
    expect((await send(port, { Host: `evil.example:${port}` })).status).toBe(403);
    expect((await send(port, { Host: "localhost.evil.example" })).status).toBe(403);
  });

  it("wants the token when there is one, and then takes any host name", async () => {
    const port = await start(TOKEN);
    const Host = "vm-box.lan";
    expect((await send(port, { Host })).status).toBe(401);
    expect((await send(port, { Host, Authorization: "Bearer correct horse" })).status).toBe(401);
    expect((await send(port, { Host, Authorization: `Bearer ${TOKEN}` })).status).toBe(200);
    expect(
      (await send(port, { Authorization: `Bearer ${TOKEN}`, Origin: "https://evil.example" })).status,
    ).toBe(403);
  });

  it("stops reading a body that is too big", async () => {
    const port = await start();
    expect((await send(port, {}, " ".repeat(2_000_000) + LIST)).status).toBe(413);
  });
});
