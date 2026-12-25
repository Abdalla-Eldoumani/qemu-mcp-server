// What the server refuses, and what it leaves behind.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasQemu, startServer } from "./server.js";

// Whether a process is still doing something. One that ended but wasn't collected yet shows as Z.
function isRunning(pid: number): boolean {
  try {
    return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)]).toString().startsWith("Z");
  } catch {
    return false;
  }
}

describe.skipIf(!hasQemu)("limits", () => {
  let dir: string;
  beforeAll(() => {
    const top = mkdtempSync(path.join(os.tmpdir(), "limits-"));
    dir = path.join(top, "vms");
    mkdirSync(dir);
    writeFileSync(path.join(top, "secret.raw"), Buffer.alloc(1 << 20));
    writeFileSync(path.join(dir, "base.raw"), Buffer.alloc(1 << 20));
    for (const [image, base] of [["sneaky.qcow2", "../secret.raw"], ["layered.qcow2", "base.raw"]]) {
      execFileSync("qemu-img", ["create", "-q", "-f", "qcow2", "-F", "raw", "-b", base, image], { cwd: dir });
    }
  });
  afterAll(() => rmSync(path.dirname(dir), { recursive: true }));

  it("opens the files under a disk image only when they're in the folder too", async () => {
    const server = await startServer({ VM_FILES_DIR: dir });
    const create = (diskImage: string) => server.call("create_vm", { arch: "x86_64", memoryMB: 128, diskImage });

    const sneaky = await create("sneaky.qcow2");
    expect(sneaky.isError).toBe(true);
    expect(sneaky.text).toMatch(/secret\.raw is outside/);
    expect((await create("layered.qcow2")).isError).toBe(false);
    await server.client.close();
  });

  it("keeps semihosting off unless the server was started with it", async () => {
    const server = await startServer();
    await expect(server.bootGuest({ semihosting: true })).rejects.toThrow(/ALLOW_SEMIHOSTING=true/);
    await server.client.close();
  });

  it("passes on QEMU's own words when it can't start, and frees the place", async () => {
    const server = await startServer({ MAX_VMS: "1", VM_FILES_DIR: dir });
    const failed = await server.call("create_vm", { arch: "x86_64", memoryMB: 128, diskImage: "base.raw" });
    expect(failed.text).toContain("Image is not in qcow2 format");

    const vm = await server.call("create_vm", { arch: "x86_64", memoryMB: 128 });
    expect(vm.isError).toBe(false);
    await server.client.close();
  });

  it.each(["SIGTERM", "SIGKILL", "a closed pipe"])("leaves no VM running after %s", async (end) => {
    const server = await startServer();
    const { pid } = await server.bootGuest();
    expect(isRunning(pid)).toBe(true);

    if (end === "a closed pipe") server.closePipe();
    else process.kill(server.pid, end);

    await expect.poll(() => isRunning(pid), { timeout: 5000 }).toBe(false);
  });
});
