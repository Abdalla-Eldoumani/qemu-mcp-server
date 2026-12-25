/** Temp directory manager for server and per-VM temp files. */

import * as fs from "fs/promises";
import { rmSync } from "fs";
import * as path from "path";
import * as os from "os";

export class TempManager {
  private basePath: string;
  private serverDir: string | null = null;

  /** Create a temp manager. Uses os.tmpdir() if no basePath given. */
  constructor(basePath?: string) {
    this.basePath = basePath ?? os.tmpdir();
  }

  /** Create the server temp directory. Must be called before other methods. */
  async init(): Promise<string> {
    await fs.mkdir(this.basePath, { recursive: true });
    // mkdtemp makes it readable by this user only. The QMP sockets inside control the VMs.
    this.serverDir = await fs.mkdtemp(path.join(this.basePath, "qemu-mcp-"));
    return this.serverDir;
  }

  /** Get the server temp directory path. Throws if init() was not called. */
  private getServerDir(): string {
    if (!this.serverDir) {
      throw new Error(
        "TempManager not initialized. Call init() before using other methods."
      );
    }
    return this.serverDir;
  }

  /** Create a subdirectory for a VM and return its path. */
  async createVmDir(vmId: string): Promise<string> {
    const vmDir = path.join(this.getServerDir(), vmId);
    await fs.mkdir(vmDir, { recursive: true });
    return vmDir;
  }

  /** Return the QMP socket file path for a VM. */
  getSocketPath(vmId: string): string {
    return path.join(this.getServerDir(), vmId, "qmp.sock");
  }

  /** Remove the temp directory for a VM. */
  async removeVmDir(vmId: string): Promise<void> {
    const vmDir = path.join(this.getServerDir(), vmId);
    await fs.rm(vmDir, { recursive: true, force: true });
  }

  /** Remove the entire server temp directory and all VM subdirectories. Synchronous, so it also works while the process exits. */
  cleanup(): void {
    const dir = this.serverDir;
    if (!dir) {
      return;
    }
    rmSync(dir, { recursive: true, force: true });
    this.serverDir = null;
  }
}
