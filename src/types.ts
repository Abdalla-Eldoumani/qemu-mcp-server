// Shared type definitions for the qemu-mcp-server project.

// Supported CPU architectures. Add more here as needed.
export type ArchType = "aarch64" | "x86_64";

// Maps each architecture to its QEMU binary name, default settings, and the options its switches add.
export const ARCH_CONFIG: Record<
  ArchType,
  { binary: string; machine: string; cpu: string; network: string[]; graphics: string[] }
> = {
  aarch64: {
    binary: "qemu-system-aarch64",
    machine: "virt",
    cpu: "cortex-a53",
    network: ["-netdev", "user,id=net0", "-device", "virtio-net-device,netdev=net0"],
    graphics: [
      "-device", "virtio-gpu-device",
      "-device", "virtio-keyboard-device",
      "-device", "virtio-tablet-device",
    ],
  },
  x86_64: {
    binary: "qemu-system-x86_64",
    machine: "pc",
    cpu: "qemu64",
    network: ["-nic", "user"],
    graphics: [], // the pc machine always has a display
  },
};

// Parameters for creating a new VM.
export interface VmConfig {
  arch: ArchType;
  memoryMB: number;
  cpus?: number;
  diskImage?: string;
  kernel?: string;
  kernelArgs?: string;
  network?: boolean;
  graphics?: boolean;
  semihosting?: boolean;
}

// Run state of a VM. Mirrors QMP's StatusInfo.
export type VmState =
  | "creating"
  | "running"
  | "paused"
  | "shutdown"
  | "crashed"
  | "destroyed";

// A live VM instance tracked by the VM manager.
export interface VmInstance {
  id: string;
  config: VmConfig;
  state: VmState;
  pid: number;
  qmpSocketPath: string;
  createdAt: Date;
  consoleBuffer: string[];
  consoleTail: string; // the row the guest hasn't finished yet
  consoleDropped: number; // rows that no longer fit in the buffer
  inputRow: number; // first row printed after the last input
}
