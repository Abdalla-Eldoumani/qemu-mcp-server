// MCP tool definitions for VM inspection: status, info, console, registers, memory, display.

import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { newestRows } from "../utils/console.js";
import type { VmManager } from "../vm-manager.js";

// Largest picture a reply carries. The guest picks its own resolution.
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;

// Register get_vm_status, get_vm_info, read_console, read_registers, read_memory, and screenshot tools.
export function registerInspectTools(
  server: McpServer,
  vmManager: VmManager,
): void {
  // Get the current status of a VM.
  server.tool(
    "get_vm_status",
    "Get the current status of a virtual machine. Returns the QMP run state (running, paused, etc.) along with VM metadata like architecture, memory, and uptime.",
    {
      vmId: z.string().describe("ID of the VM to check"),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const vm = vmManager.getVm(params.vmId);
        const qmpStatus = await vmManager.executeQmp(
          params.vmId,
          "query-status",
        );
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  vmId: vm.id,
                  state: vm.state,
                  qmpStatus,
                  arch: vm.config.arch,
                  memoryMB: vm.config.memoryMB,
                  cpus: vm.config.cpus,
                  pid: vm.pid,
                  createdAt: vm.createdAt.toISOString(),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Failed to get status for VM ${params.vmId}: ${(err as Error).message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  // Get detailed info about a VM including CPUs and block devices.
  server.tool(
    "get_vm_info",
    "Get detailed information about a virtual machine. Returns combined data from QMP: run status, CPU topology, and block device configuration. More detailed than get_vm_status.",
    {
      vmId: z.string().describe("ID of the VM to inspect"),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const vm = vmManager.getVm(params.vmId);
        const [status, cpus, blockDevices] = await Promise.all([
          vmManager.executeQmp(params.vmId, "query-status"),
          vmManager.executeQmp(params.vmId, "query-cpus-fast"),
          vmManager.executeQmp(params.vmId, "query-block"),
        ]);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  vmId: vm.id,
                  state: vm.state,
                  config: vm.config,
                  pid: vm.pid,
                  createdAt: vm.createdAt.toISOString(),
                  qmp: {
                    status,
                    cpus,
                    blockDevices,
                  },
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Failed to get info for VM ${params.vmId}: ${(err as Error).message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  // Read recent serial console output.
  server.tool(
    "read_console",
    "Read recent serial console output from a virtual machine. Returns the last N lines from the console buffer, up to 64 KB. Useful for checking boot progress, command output, or error messages.",
    {
      vmId: z.string().describe("ID of the VM to read console from"),
      lines: z
        .number()
        .int()
        .min(1)
        .max(10000)
        .optional()
        .describe("Number of recent lines to return (default: all available)"),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const output = vmManager.getConsoleOutput(params.vmId, params.lines);
        return {
          content: [
            {
              type: "text" as const,
              text: output.length > 0
                ? newestRows(output)
                : "(no console output yet)",
            },
          ],
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Failed to read console for VM ${params.vmId}: ${(err as Error).message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  // Ask QEMU's monitor for something it only prints as text.
  const monitor = async (vmId: string, command: string, failure: string) => {
    try {
      const answer = await vmManager.executeQmp(vmId, "human-monitor-command", {
        "command-line": command,
      });
      return {
        content: [{ type: "text" as const, text: String(answer).replace(/\r/g, "").trim() }],
      };
    } catch (err) {
      return {
        content: [{ type: "text" as const, text: `${failure}: ${(err as Error).message}` }],
        isError: true,
      };
    }
  };

  // Read the CPU registers.
  server.tool(
    "read_registers",
    "Read a virtual machine's CPU registers: program counter, stack pointer, general registers and flags. Pause the VM first if they should hold still. To name the function the program counter is in, look the address up in the kernel's symbol table.",
    {
      vmId: z.string().describe("ID of the VM to read"),
      allCpus: z
        .boolean()
        .optional()
        .describe("Read every core instead of only the first (default false)"),
    },
    { readOnlyHint: true },
    (params) =>
      monitor(
        params.vmId,
        params.allCpus ? "info registers -a" : "info registers",
        `Failed to read registers of VM ${params.vmId}`,
      ),
  );

  // Read guest memory into the reply.
  server.tool(
    "read_memory",
    "Read a virtual machine's memory and return the values in hex, 8 bytes each. The address is the one the guest's first core sees, through its page tables when it has them on. Reading a device's registers can change the device, the same as when the guest reads them.",
    {
      vmId: z.string().describe("ID of the VM to read"),
      address: z
        .string()
        .regex(/^0x[0-9a-fA-F]{1,16}$/, "Write the address in hex, like 0x40080000.")
        .describe("Address to start at, in hex, for example 0x40080000"),
      count: z
        .number()
        .int()
        .min(1)
        .max(512)
        .optional()
        .describe("How many 8-byte values to read (1-512, default 8)"),
    },
    { readOnlyHint: true },
    (params) =>
      monitor(
        params.vmId,
        `x /${params.count ?? 8}gx ${params.address}`,
        `Failed to read memory of VM ${params.vmId}`,
      ),
  );

  // Return the display as a picture.
  server.tool(
    "screenshot",
    "Take a picture of a virtual machine's display. x86_64 VMs always have one, and aarch64 VMs have one when they were created with graphics on. For text output from the serial port, use read_console.",
    {
      vmId: z.string().describe("ID of the VM to look at"),
    },
    { readOnlyHint: true },
    async (params) => {
      try {
        const vm = vmManager.getVm(params.vmId);
        const file = path.join(path.dirname(vm.qmpSocketPath), "screen.png");
        await vmManager.executeQmp(params.vmId, "screendump", { filename: file, format: "png" });
        const picture = await readFile(file);
        await rm(file);
        if (picture.length > MAX_PICTURE_BYTES) {
          throw new Error(`The picture is ${picture.length} bytes, more than a reply can carry.`);
        }
        return {
          content: [
            {
              type: "image" as const,
              data: picture.toString("base64"),
              mimeType: "image/png",
            },
          ],
        };
      } catch (err) {
        const message = (err as Error).message;
        const hint = message.includes("'format'") ? " Pictures need QEMU 7.1 or newer." : "";
        return {
          content: [
            {
              type: "text" as const,
              text: `Failed to take a screenshot of VM ${params.vmId}: ${message}${hint}`,
            },
          ],
          isError: true,
        };
      }
    },
  );
}
