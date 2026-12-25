// MCP tool definitions for VM execution: console input, wait for output.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { newestRows } from "../utils/console.js";
import type { VmManager } from "../vm-manager.js";

// Pause execution for a given number of milliseconds.
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Register send_console_input and wait_for_console_output tools.
export function registerExecTools(
  server: McpServer,
  vmManager: VmManager,
): void {
  // Send text to the VM serial console.
  server.tool(
    "send_console_input",
    "Send text to a virtual machine's serial console stdin. The text is written directly to the serial port. Add a newline character (\\n) to simulate pressing Enter.",
    {
      vmId: z.string().describe("ID of the VM to send input to"),
      text: z
        .string()
        .max(10000)
        .describe(
          "Text to send to the serial console. Include \\n for Enter key.",
        ),
    },
    async (params) => {
      try {
        vmManager.sendConsoleInput(params.vmId, params.text);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  vmId: params.vmId,
                  bytesSent: Buffer.byteLength(params.text),
                  status: "sent",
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
              text: `Failed to send console input to VM ${params.vmId}: ${(err as Error).message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  // Wait for a pattern to appear in console output.
  server.tool(
    "wait_for_console_output",
    "Wait for a specific text pattern to appear in a VM's serial console output. Looks at everything printed since the last send_console_input, or since boot when nothing has been sent. Returns the matching line and surrounding context as soon as it's there, and an error with the recent output if it isn't there by the timeout or the VM has stopped.",
    {
      vmId: z.string().describe("ID of the VM to monitor"),
      pattern: z
        .string()
        .max(500)
        .describe(
          "Plain text to search for in the console output. Matched as a substring.",
        ),
      timeoutMs: z
        .number()
        .int()
        .min(100)
        .max(300000)
        .optional()
        .describe(
          "Maximum time to wait in milliseconds (default: 30000, max: 300000)",
        ),
    },
    { readOnlyHint: true },
    async (params, { signal }) => {
      const timeout = params.timeoutMs ?? 30000;
      const pollInterval = 100;
      const deadline = Date.now() + timeout;

      try {
        for (;;) {
          // Asked before looking, so whatever a VM printed on its way out is still searched.
          const alive = vmManager.isAlive(params.vmId);
          const found = vmManager.findOnConsole(params.vmId, params.pattern);
          if (found >= 0) {
            const lines = vmManager.getConsoleOutput(params.vmId);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      vmId: params.vmId,
                      matched: true,
                      matchedLine: lines[found],
                      lineIndex: found,
                      context: lines.slice(Math.max(0, found - 3), found + 4).join("\n"),
                    },
                    null,
                    2,
                  ),
                },
              ],
            };
          }
          if (!alive || signal.aborted || Date.now() >= deadline) break;
          await sleep(pollInterval);
        }

        // It isn't there, and either time is up or nothing more is coming.
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  vmId: params.vmId,
                  matched: false,
                  pattern: params.pattern,
                  state: vmManager.getVm(params.vmId).state,
                  timeoutMs: timeout,
                  recentOutput: newestRows(vmManager.getConsoleOutput(params.vmId, 20)),
                },
                null,
                2,
              ),
            },
          ],
          isError: true,
        };
      } catch (err) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Failed to wait for console output on VM ${params.vmId}: ${(err as Error).message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );
}
