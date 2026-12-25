// The serial console, with real guests on both architectures.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasQemu, startServer, type Server } from "./server.js";

describe.skipIf(!hasQemu)("console", () => {
  let server: Server;
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(() => server.client.close());

  it("returns the 41 lines the guest printed as 41 rows", async () => {
    const { vmId } = await server.bootGuest();
    const { text } = await server.call("read_console", { vmId });

    const steps = Array.from({ length: 40 }, (_, i) => `boot step ${i + 1} of 40`);
    expect(text.split("\n")).toEqual([...steps, "ready"]);
  });

  it("shows the BIOS when an x86_64 VM has nothing to boot", async () => {
    const vm = await server.call("create_vm", { arch: "x86_64", memoryMB: 128 });
    const { vmId } = JSON.parse(vm.text);

    const found = await server.call("wait_for_console_output", { vmId, pattern: "Booting from Hard Disk" });
    expect(found.isError).toBe(false);
  });

  it("gives every byte that's typed to the guest", async () => {
    const { vmId } = await server.bootGuest();

    // Ctrl-A c switches a QEMU console over to QEMU's own command line when the two share it.
    await server.call("send_console_input", { vmId, text: "\x01cquit\n" });
    const found = await server.call("wait_for_console_output", { vmId, pattern: "presses: 1" });
    expect(found.isError).toBe(false);
  });

  it("stops waiting when the VM is gone", async () => {
    const { vmId, pid } = await server.bootGuest();
    const waiting = server.call("wait_for_console_output", { vmId, pattern: "never printed" });
    process.kill(pid, "SIGKILL");

    const { isError, text } = await waiting;
    expect(isError).toBe(true);
    expect(JSON.parse(text).state).toBe("crashed");
  });
});
