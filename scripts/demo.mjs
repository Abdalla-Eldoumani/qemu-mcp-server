// Boots the small guest from the tests, lets it count, and takes it back in time.
// Each row is a tool call and what came back.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repo = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), "demo-"));
copyFileSync(path.join(repo, "tests/fixtures/guest/guest.elf"), path.join(dir, "guest.elf"));
execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", path.join(dir, "blank.qcow2"), "16M"]);

const client = new Client({ name: "demo", version: "0" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(repo, "dist/index.js")],
    env: { ...process.env, VM_FILES_DIR: dir, LOG_LEVEL: "error" },
  }),
);

let vmId;
async function call(name, args) {
  const result = await client.callTool({ name, arguments: { vmId, ...args } });
  const [{ text }] = result.content;
  if (result.isError) throw new Error(`${name}: ${text}`);
  return text;
}
const row = (tool, args, answer) => console.log(tool.padEnd(20) + args.padEnd(28) + answer);

try {
  const vm = { arch: "aarch64", memoryMB: 128, kernel: "guest.elf", diskImage: "blank.qcow2" };
  vmId = JSON.parse(await call("create_vm", vm)).vmId;
  row("create_vm", "guest.elf, 128 MB", vmId);

  const waitFor = async (pattern) =>
    JSON.parse(await call("wait_for_console_output", { pattern })).matchedLine;
  const pressEnter = async () => {
    await call("send_console_input", { text: "\n" });
    row("send_console_input", "Enter", await waitFor("presses"));
  };
  const readCounter = async () => {
    const memory = await call("read_memory", { address: "0x40081000", count: 1 });
    row("read_memory", "0x40081000", memory.split(": ")[1]);
  };
  const snapshot = async (tool) => {
    const start = performance.now();
    await call(tool, { name: "earlier" });
    row(tool, "earlier", `${Math.round(performance.now() - start)} ms`);
  };

  await waitFor("ready");
  await pressEnter();
  await snapshot("save_snapshot");
  await pressEnter();
  await pressEnter();
  await readCounter();
  await snapshot("load_snapshot");
  await readCounter();
  await pressEnter();
} finally {
  await client.close();
  rmSync(dir, { recursive: true });
}
