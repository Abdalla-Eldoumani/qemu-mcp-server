// Starts the built server the way an MCP client does, and calls its tools.

import { execFileSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export const GUEST = path.join(ROOT, "tests/fixtures/guest/guest.elf");

// Neither architecture's tests make sense without the other, so both have to be there.
export const hasQemu = ["qemu-system-aarch64", "qemu-system-x86_64", "qemu-img"].every((program) => {
  try {
    execFileSync(program, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
});

if (process.env.CI && !hasQemu) throw new Error("These tests need QEMU, and it isn't installed.");

export type Server = Awaited<ReturnType<typeof startServer>>;

export async function startServer(env: Record<string, string> = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, "dist/index.js")],
    cwd: ROOT,
    env: { ...(process.env as Record<string, string>), ...env },
    stderr: "ignore",
  });
  const client = new Client({ name: "tests", version: "0.0.1" });
  await client.connect(transport);

  // Call a tool and return the first thing it answers with.
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as [{ text?: string; data?: string; mimeType?: string }];
    return { ...first, text: first.text ?? "", isError: Boolean(result.isError) };
  };

  return {
    client,
    call,
    pid: transport.pid!,
    // Only close the pipe. client.close() follows up with a signal, which hides a server that ignores it.
    closePipe: () => (transport as unknown as { _process: ChildProcess })._process.stdin!.end(),
    // Boot the test guest and wait until it's ready.
    async bootGuest(args: Record<string, unknown> = {}): Promise<{ vmId: string; pid: number }> {
      const vm = await call("create_vm", { arch: "aarch64", memoryMB: 128, kernel: GUEST, ...args });
      if (vm.isError) throw new Error(vm.text);
      const { vmId, pid } = JSON.parse(vm.text);
      await call("wait_for_console_output", { vmId, pattern: "ready" });
      return { vmId, pid };
    },
    // Press Enter in the test guest and return the row it answers with.
    async pressEnter(vmId: string): Promise<string> {
      await call("send_console_input", { vmId, text: "\n" });
      const found = await call("wait_for_console_output", { vmId, pattern: "presses: " });
      return JSON.parse(found.text).matchedLine;
    },
  };
}
