// Going back in time, with a real guest and a real disk image.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GUEST, hasQemu, startServer, type Server } from "./server.js";

describe.skipIf(!hasQemu)("snapshots", () => {
  let dir: string;
  let disk: string;
  let server: Server;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "snapshots-"));
    // The comma is there because QEMU ends a file name at one unless it's told not to.
    disk = path.join(dir, "blank,1.qcow2");
    execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", disk, "16M"]);
    await copyFile(GUEST, path.join(dir, "guest.elf"));
    server = await startServer({ VM_FILES_DIR: dir });
  });
  afterAll(async () => {
    await server.client.close();
    rmSync(dir, { recursive: true });
  });

  it("puts the guest back the way it was", async () => {
    const before = readFileSync(disk);
    const { vmId } = await server.bootGuest({ kernel: "guest.elf", diskImage: disk });

    expect(await server.pressEnter(vmId)).toBe("presses: 1");
    expect((await server.call("save_snapshot", { vmId, name: "one" })).isError).toBe(false);
    expect((await server.call("list_snapshots", { vmId })).text).toContain("one");
    expect(await server.pressEnter(vmId)).toBe("presses: 2");
    expect(await server.pressEnter(vmId)).toBe("presses: 3");

    expect((await server.call("load_snapshot", { vmId, name: "one" })).isError).toBe(false);
    expect(await server.pressEnter(vmId)).toBe("presses: 2");

    expect(readFileSync(disk).equals(before)).toBe(true);
  });

  it("says a snapshot needs a disk", async () => {
    const { vmId } = await server.bootGuest({ kernel: "guest.elf" });
    const { isError, text } = await server.call("save_snapshot", { vmId, name: "one" });

    expect(isError).toBe(true);
    expect(text).toContain("diskImage");
  });
});
