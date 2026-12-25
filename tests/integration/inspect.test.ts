// Reading a real guest: its details, registers, memory and display.

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GUEST, hasQemu, startServer, type Server } from "./server.js";

describe.skipIf(!hasQemu)("inspection", () => {
  let server: Server;
  let vmId: string;
  beforeAll(async () => {
    server = await startServer();
    ({ vmId } = await server.bootGuest({ cpus: 2, graphics: true }));
  });
  afterAll(() => server.client.close());

  it("puts each answer in its own field", async () => {
    const { qmp } = JSON.parse((await server.call("get_vm_info", { vmId })).text);
    expect(qmp.status.status).toBe("running");
    expect(qmp.cpus.map((cpu: object) => Object(cpu)["cpu-index"])).toEqual([0, 1]);
    expect(qmp.blockDevices.every((device: object) => "device" in device)).toBe(true);
  });

  it("reads the registers of a paused guest", async () => {
    await server.call("pause_vm", { vmId });
    const first = (await server.call("read_registers", { vmId })).text;
    const again = (await server.call("read_registers", { vmId })).text;
    const all = (await server.call("read_registers", { vmId, allCpus: true })).text;
    await server.call("resume_vm", { vmId });

    // It waits for a key in main(), which is somewhere in the first page.
    expect(first).toMatch(/PC=0000000040080[0-9a-f]{3}/);
    expect(again).toBe(first);
    expect(all).toContain("CPU#1");
  });

  it("reads the bytes the kernel file put in memory", async () => {
    // The first loaded segment starts at 0x1000 in the file and at 0x40080000 in memory.
    const word = readFileSync(GUEST).readBigUInt64LE(0x1000).toString(16).padStart(16, "0");
    const { text } = await server.call("read_memory", { vmId, address: "0x40080000", count: 1 });
    expect(text).toBe(`0000000040080000: 0x${word}`);
  });

  it("sees a number change where the guest keeps it", async () => {
    const presses = async () => {
      const { text } = await server.call("read_memory", { vmId, address: "0x40081000", count: 1 });
      return Number(text.split(": ")[1]);
    };
    expect(await presses()).toBe(0);
    await server.pressEnter(vmId);
    expect(await presses()).toBe(1);
  });

  it("only takes an address, not another command", async () => {
    const { isError } = await server.call("read_memory", { vmId, address: "0x40080000; quit" });
    expect(isError).toBe(true);
  });

  it("takes a picture of the display", async () => {
    const { mimeType, data } = await server.call("screenshot", { vmId });
    expect(mimeType).toBe("image/png");
    expect(Buffer.from(data!, "base64").subarray(1, 4).toString()).toBe("PNG");
  });
});
