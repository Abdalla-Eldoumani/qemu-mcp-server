// Central VM manager. Spawns QEMU processes, connects QMP, tracks lifecycle.

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { QmpClient } from "./qmp/client.js";
import { type VmConfig, type VmInstance, ARCH_CONFIG } from "./types.js";
import { cleanRow, MAX_ROW_LENGTH } from "./utils/console.js";
import { allowedFile } from "./utils/files.js";
import { generateVmId } from "./utils/id.js";
import { TempManager } from "./utils/temp.js";
import * as logger from "./utils/logger.js";
import { getConfig } from "./config/index.js";

// Check if a QEMU binary is available on PATH or in the configured directory.
export function checkQemuAvailable(): { available: string[]; missing: string[] } {
  const config = getConfig();
  const available: string[] = [];
  const missing: string[] = [];

  for (const [arch, info] of Object.entries(ARCH_CONFIG)) {
    const binary = config.qemuBinaryDir
      ? path.join(config.qemuBinaryDir, info.binary)
      : info.binary;
    (probeQemu(binary) ? available : missing).push(arch);
  }

  return { available, missing };
}

// QEMU's own seccomp filter: a guest that breaks out of QEMU still can't start a program.
const SANDBOX = ["-sandbox", "on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny"];

// The sandbox options this QEMU takes, or null when there's no QEMU at that path.
// Builds without seccomp, like the ones for macOS, refuse them.
function probeQemu(binary: string): string[] | null {
  for (const options of [SANDBOX, []]) {
    try {
      execFileSync(binary, [...options, "--version"], { stdio: "ignore" });
      return options;
    } catch {
      // try the next one
    }
  }
  return null;
}

// A comma ends the value in a QEMU option and starts the next one, so a file name has to double it.
function optionValue(file: string): string {
  return file.replace(/,/g, ",,");
}

function hasStopped(vm: VmInstance): boolean {
  return vm.state === "shutdown" || vm.state === "crashed";
}

// How long to wait between QMP socket connection retries.
const QMP_RETRY_DELAY_MS = 200;

// Maximum number of retries when waiting for the QMP socket.
const QMP_MAX_RETRIES = 25;

// Manages a pool of QEMU virtual machines.
export class VmManager {
  private vms: Map<string, VmInstance> = new Map();
  private qmpClients: Map<string, QmpClient> = new Map();
  private processes: Map<string, ChildProcess> = new Map();
  private tempManager: TempManager;
  private initialized = false;

  constructor() {
    const config = getConfig();
    this.tempManager = new TempManager(config.vmTempDir || undefined);
  }

  // Find QEMU and set up the temp directory.
  async init(): Promise<void> {
    if (this.initialized) return;

    // Check that at least one QEMU binary is available.
    const { available, missing } = checkQemuAvailable();
    if (available.length === 0) {
      throw new Error(
        "No QEMU binaries found. Install QEMU and make sure it is on your PATH.\n" +
          "  Ubuntu/Debian: sudo apt install qemu-system-arm qemu-system-x86\n" +
          "  macOS: brew install qemu\n" +
          "  Or set QEMU_BINARY_DIR to the directory containing QEMU binaries."
      );
    }
    if (missing.length > 0) {
      logger.warn("Some QEMU architectures are not available.", { missing, available });
    }
    logger.info("QEMU binaries found.", { available });

    await this.tempManager.init();
    this.initialized = true;

    logger.info("VM manager initialized.");
  }

  // Create and boot a new VM with the given config.
  async createVm(config: VmConfig): Promise<VmInstance> {
    const { maxVms, qemuBinaryDir, vmFilesDir, allowSemihosting } = getConfig();

    if (this.listVms().filter((vm) => !hasStopped(vm)).length >= maxVms) {
      throw new Error(
        `Cannot create VM. Already at the maximum of ${maxVms} VMs. ` +
          `Destroy an existing VM first.`
      );
    }
    if (config.semihosting && !allowSemihosting) {
      throw new Error(
        "Semihosting is off. It lets the guest open any file and run commands on this computer, " +
          "so only the person who runs this server can allow it, by setting ALLOW_SEMIHOSTING=true."
      );
    }

    const archConfig = ARCH_CONFIG[config.arch];
    const kernel = config.kernel && allowedFile(config.kernel, vmFilesDir);
    const diskImage = config.diskImage && allowedFile(config.diskImage, vmFilesDir);

    // Build the QEMU binary path and verify it exists.
    const binary = qemuBinaryDir
      ? path.join(qemuBinaryDir, archConfig.binary)
      : archConfig.binary;

    const sandbox = probeQemu(binary);
    if (!sandbox) {
      throw new Error(
        `QEMU binary "${binary}" not found. Install qemu-system-${config.arch} and make sure it is on your PATH.`
      );
    }

    // Tracked before the first await, so calls that arrive together see each other's VMs.
    const vmId = generateVmId();
    const socketPath = this.tempManager.getSocketPath(vmId);
    const instance: VmInstance = {
      id: vmId,
      config,
      state: "creating",
      pid: 0,
      qmpSocketPath: socketPath,
      createdAt: new Date(),
      consoleBuffer: [],
      consoleTail: "",
      consoleDropped: 0,
      inputRow: 0,
    };
    this.vms.set(vmId, instance);

    // Build the command line arguments.
    const args: string[] = [
      ...sandbox,
      "-machine", archConfig.machine,
      "-cpu", archConfig.cpu,
      "-m", String(config.memoryMB),
      "-smp", String(config.cpus || 1),
      "-nographic",
      // Not mon:stdio. There, Ctrl-A c on the console opens QEMU's monitor, which can run commands on the host.
      "-serial", "stdio",
      "-monitor", "none",
      "-qmp", `unix:${optionValue(socketPath)},server=on,wait=off`,
      "-S", // wait, so the disk's files can be checked before the guest runs
      ...(config.network ? archConfig.network : ["-nic", "none"]),
      ...(config.graphics ? archConfig.graphics : []),
    ];

    if (diskImage) {
      args.push("-drive", `file=${optionValue(diskImage)},format=qcow2,if=virtio`);
      args.push("-snapshot");
    }

    if (kernel) {
      args.push("-kernel", kernel);
    }

    if (config.kernelArgs) {
      args.push("-append", config.kernelArgs);
    }

    if (config.semihosting) {
      args.push("-semihosting-config", "enable=on,target=native");
    }

    let qemuSaid = "";
    try {
      const vmDir = await this.tempManager.createVmDir(vmId);
      logger.info("Spawning QEMU process.", { vmId, binary, arch: config.arch });

      // In its own temp folder, so whatever it writes by a relative name goes away with it.
      const proc = spawn(binary, args, {
        stdio: ["pipe", "pipe", "pipe"],
        cwd: vmDir,
      });
      this.processes.set(vmId, proc);
      instance.pid = proc.pid ?? 0;

      this.captureConsole(instance, proc);
      this.watchProcess(instance, proc);

      proc.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString().trim();
        if (!text) return;
        qemuSaid = `${qemuSaid} ${text}`.slice(-2000);
        logger.warn("QEMU stderr output.", { vmId, text });
      });

      const qmpClient = new QmpClient(socketPath, getConfig().qmpTimeoutMs);
      qmpClient.on("error", (err: Error) => {
        logger.warn("Unreadable message from QEMU.", { vmId, error: err.message });
      });
      this.qmpClients.set(vmId, qmpClient);
      await this.waitForQmp(qmpClient, proc);

      if (diskImage) {
        await this.checkDiskFiles(qmpClient, vmFilesDir);
      }
      await qmpClient.execute("cont");
    } catch (err) {
      // It never ran, so it shouldn't stay in the list or keep its place under the limit.
      const failed = hasStopped(instance);
      this.processes.get(vmId)?.kill("SIGKILL");
      await this.forget(vmId);
      throw failed && qemuSaid ? new Error(`QEMU didn't start. It said:${qemuSaid}`) : err;
    }

    instance.state = "running";
    logger.info("VM created and running.", { vmId, pid: instance.pid });

    return instance;
  }

  // Put the guest's serial output together into whole rows.
  private captureConsole(vm: VmInstance, proc: ChildProcess): void {
    const { consoleBufferLines } = getConfig();
    const decoder = new StringDecoder("utf8");

    proc.stdout?.on("data", (chunk: Buffer) => {
      // A read can stop anywhere in a row, so the unfinished end waits for the next one.
      const rows = (vm.consoleTail + decoder.write(chunk)).split("\n");
      vm.consoleTail = rows.pop() ?? "";
      while (vm.consoleTail.length > MAX_ROW_LENGTH) {
        rows.push(vm.consoleTail.slice(0, MAX_ROW_LENGTH));
        vm.consoleTail = vm.consoleTail.slice(MAX_ROW_LENGTH);
      }

      vm.consoleBuffer.push(...rows.map(cleanRow).filter((row) => row !== ""));
      const extra = vm.consoleBuffer.length - consoleBufferLines;
      if (extra > 0) {
        vm.consoleBuffer.splice(0, extra);
        vm.consoleDropped += extra;
      }
    });
  }

  // Record how the process ends, and make sure it doesn't outlive this server.
  private watchProcess(vm: VmInstance, proc: ChildProcess): void {
    proc.on("error", (err) => {
      logger.error("QEMU process error.", { vmId: vm.id, error: err.message });
    });
    // The guest can go away while something is still being typed into it.
    proc.stdin?.on("error", () => {});
    if (!proc.pid) return;

    // After a SIGKILL nothing here gets to run. This shell waits for its pipe to close and then ends the VM.
    const watchdog = spawn("sh", ["-c", 'read _; kill -9 "$0"', String(proc.pid)], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    watchdog.on("error", (err) => {
      logger.warn("No watchdog for the VM.", { vmId: vm.id, error: err.message });
    });

    proc.on("exit", (code, signal) => {
      watchdog.kill();
      // QEMU exits with 0 when the guest powers itself off.
      vm.state = code === 0 ? "shutdown" : "crashed";
      logger.info("QEMU process exited.", { vmId: vm.id, code, signal });
      this.qmpClients.get(vm.id)?.disconnect().catch(() => {});
    });
  }

  // A disk image can name other files to read underneath it. QEMU has opened them all by now, and
  // the guest hasn't run yet.
  private async checkDiskFiles(client: QmpClient, filesDir: string): Promise<void> {
    const nodes = (await client.execute("query-named-block-nodes", { flat: true })) as Array<{
      drv: string;
      file: string;
    }>;
    for (const { drv, file } of nodes) {
      if (drv === "file") {
        // The overlay that -snapshot writes to is deleted as soon as it's open.
        if (existsSync(file)) allowedFile(file, filesDir);
      } else if (drv !== "qcow2" && drv !== "raw") {
        throw new Error(`The disk image reads from ${file} through "${drv}". Only local files are allowed.`);
      }
    }
  }

  // Retry connecting the QMP client until the socket is ready.
  private async waitForQmp(client: QmpClient, proc: ChildProcess): Promise<void> {
    for (let attempt = 0; attempt < QMP_MAX_RETRIES; attempt++) {
      try {
        await client.connect();
        return;
      } catch {
        if (proc.exitCode !== null || !proc.pid) {
          throw new Error(`QEMU exited with code ${proc.exitCode} before it was ready.`);
        }

        await this.delay(QMP_RETRY_DELAY_MS);
      }
    }

    throw new Error(
      `QMP socket did not become available after ${QMP_MAX_RETRIES} retries. ` +
        `QEMU may have failed to start. Check logs for details.`
    );
  }

  // Destroy a VM: send quit command, wait for process exit, clean up.
  async destroyVm(vmId: string): Promise<void> {
    const vm = this.requireVm(vmId);
    const client = this.qmpClients.get(vmId);
    const proc = this.processes.get(vmId);

    // Send QMP quit if connected.
    if (client?.isConnected) {
      try {
        await client.execute("quit");
      } catch {
        logger.warn("Failed to send QMP quit command. Forcing process kill.", { vmId });
      }
      await client.disconnect();
    }

    // Wait for the process to exit, or force kill.
    if (proc && proc.exitCode === null && !proc.signalCode) {
      await this.waitForProcessExit(proc, vmId);
    }

    vm.state = "destroyed";
    await this.forget(vmId);
    logger.info("VM destroyed.", { vmId });
  }

  // Drop every reference to a VM and its temp files.
  private async forget(vmId: string): Promise<void> {
    this.qmpClients.delete(vmId);
    this.processes.delete(vmId);
    this.vms.delete(vmId);

    await this.tempManager.removeVmDir(vmId).catch((err) => {
      logger.warn("Failed to remove VM temp directory.", { vmId, error: String(err) });
    });
  }

  // Wait for a process to exit with a timeout, then force kill.
  private async waitForProcessExit(proc: ChildProcess, vmId: string): Promise<void> {
    const timeout = 5000;
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        logger.warn("QEMU process did not exit in time. Sending SIGKILL.", { vmId });
        proc.kill("SIGKILL");
        resolve();
      }, timeout);

      proc.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  // Look up a VM by ID. Throws if not found.
  getVm(vmId: string): VmInstance {
    return this.requireVm(vmId);
  }

  // Return all tracked VM instances.
  listVms(): VmInstance[] {
    return Array.from(this.vms.values());
  }

  // Pause a running VM.
  async pauseVm(vmId: string): Promise<void> {
    const vm = this.requireVm(vmId);
    const client = this.requireQmpClient(vmId);

    await client.execute("stop");
    vm.state = "paused";
    logger.info("VM paused.", { vmId });
  }

  // Resume a paused VM.
  async resumeVm(vmId: string): Promise<void> {
    const vm = this.requireVm(vmId);
    const client = this.requireQmpClient(vmId);

    await client.execute("cont");
    vm.state = "running";
    logger.info("VM resumed.", { vmId });
  }

  // Reset a VM (like pressing the reset button).
  async resetVm(vmId: string): Promise<void> {
    this.requireVm(vmId);
    const client = this.requireQmpClient(vmId);

    await client.execute("system_reset");
    logger.info("VM reset.", { vmId });
  }

  // Request a graceful shutdown (like pressing the power button). The state changes when QEMU exits.
  async shutdownVm(vmId: string): Promise<void> {
    this.requireVm(vmId);
    const client = this.requireQmpClient(vmId);

    await client.execute("system_powerdown");
    logger.info("VM shutdown requested.", { vmId });
  }

  // Return the last N rows of the console. A prompt has no newline yet, so the unfinished row counts too.
  getConsoleOutput(vmId: string, lines?: number): string[] {
    const vm = this.requireVm(vmId);
    const tail = cleanRow(vm.consoleTail);
    const rows = tail ? [...vm.consoleBuffer, tail] : vm.consoleBuffer;
    return rows.slice(-(lines ?? rows.length));
  }

  // Find text in the rows printed since the last input, so a prompt from before it doesn't count.
  // Returns an index into getConsoleOutput(), or -1.
  findOnConsole(vmId: string, text: string): number {
    const vm = this.requireVm(vmId);
    const from = vm.inputRow - vm.consoleDropped;
    return this.getConsoleOutput(vmId).findIndex((row, i) => i >= from && row.includes(text));
  }

  // Whether the VM can still print anything.
  isAlive(vmId: string): boolean {
    return !hasStopped(this.requireVm(vmId));
  }

  // Write text to the VM's serial console stdin.
  sendConsoleInput(vmId: string, text: string): void {
    const vm = this.requireVm(vmId);
    const proc = this.processes.get(vmId);

    if (!proc?.stdin?.writable) {
      throw new Error(
        `Cannot write to VM "${vmId}" stdin. The process stdin is not available.`
      );
    }

    // The row being typed on belongs to the past as well.
    const typingOn = cleanRow(vm.consoleTail) ? 1 : 0;
    vm.inputRow = vm.consoleDropped + vm.consoleBuffer.length + typingOn;
    proc.stdin.write(text);
  }

  // Execute a raw QMP command on a VM.
  async executeQmp(
    vmId: string,
    command: string,
    args?: Record<string, unknown>
  ): Promise<unknown> {
    this.requireVm(vmId);
    const client = this.requireQmpClient(vmId);
    return client.execute(command, args);
  }

  // End every VM and remove the temp files. Nothing here waits, so it also works while the process
  // exits, and nothing is lost, because guests only write to a throwaway overlay.
  shutdown(): void {
    for (const proc of this.processes.values()) {
      proc.kill("SIGKILL");
    }
    this.qmpClients.clear();
    this.processes.clear();
    this.vms.clear();
    this.tempManager.cleanup();
  }

  // Look up a VM or throw a descriptive error.
  private requireVm(vmId: string): VmInstance {
    const vm = this.vms.get(vmId);
    if (!vm) {
      throw new Error(
        `VM "${vmId}" not found. Use list_vms to see available VMs.`
      );
    }
    return vm;
  }

  // Look up a QMP client or throw a descriptive error.
  private requireQmpClient(vmId: string): QmpClient {
    const client = this.qmpClients.get(vmId);
    if (!client || !client.isConnected) {
      throw new Error(
        `QMP client for VM "${vmId}" is not connected. The VM may have crashed or been destroyed.`
      );
    }
    return client;
  }

  // Sleep helper.
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
