# qemu-mcp-server

qemu-mcp-server lets an AI assistant run virtual machines. It can boot one, type on its console, pause it, read what's in it, and put it back the way it was a minute ago.

![The assistant's calls on the left, the VM's console on the right. A kernel boots to its prompt, gets paused so its registers can be read, and has a snapshot taken. A file is made. Loading the snapshot makes the file disappear. At the end a second VM shows the kernel's desktop.](docs/aeos.gif)

The kernel in the recording is [AEOS](https://github.com/Abdalla-Eldoumani/aeos), which I also wrote. It's one real run. I added pauses between the calls so you can read them, and cut the few seconds the second VM needs to draw its desktop.

## Try it

You need Node 20 or newer, and QEMU.

```bash
sudo apt install qemu-system-arm qemu-system-x86 qemu-utils    # Debian, Ubuntu
sudo dnf install qemu-system-aarch64 qemu-system-x86 qemu-img  # Fedora
brew install qemu                                              # macOS
```

Then add the server to your MCP client. Claude Desktop and Cursor both take this in their config file.

```json
{
  "mcpServers": {
    "qemu": {
      "command": "npx",
      "args": ["-y", "github:Abdalla-Eldoumani/qemu-mcp-server"]
    }
  }
}
```

In Claude Code it's `claude mcp add qemu -- npx -y github:Abdalla-Eldoumani/qemu-mcp-server`. The first start builds the server from this repo, which takes about 15 seconds. The one on npm is an older version. On Windows it has to run inside WSL, and [docs/setup.md](docs/setup.md) shows how.

Now ask for this.

> Create an x86_64 VM with 128MB of memory and tell me what you see on the console.

There's nothing on that machine to boot, so you get to watch the BIOS look for something.

```
SeaBIOS (version 1.16.3-debian-1.16.3-2)
Booting from Hard Disk...
Boot failed: could not read the boot disk
Booting from Floppy...
Boot failed: could not read the boot disk
Booting from DVD/CD...
Boot failed: Could not read from CDROM (code 0003)
No bootable device.
```

To boot your own kernels and disk images, put them in one folder and tell the server where it is by adding `"env": { "VM_FILES_DIR": "/home/you/vms" }` next to `args`. After that you can ask for things like this.

> Boot kernel.elf with blank.qcow2 as its disk, pause it at the prompt, and tell me which function it's in.

## See it go back in time

Clone the repo, run `npm ci`, then `npm run demo`. It boots a [small guest](tests/fixtures/guest/main.c) that counts how often Enter gets pressed, takes a snapshot at 1, lets it reach 3, and loads the snapshot.

```
create_vm           guest.elf, 128 MB           fast-bee-4128
send_console_input  Enter                       presses: 1
save_snapshot       earlier                     157 ms
send_console_input  Enter                       presses: 2
send_console_input  Enter                       presses: 3
read_memory         0x40081000                  0x0000000000000003
load_snapshot       earlier                     83 ms
read_memory         0x40081000                  0x0000000000000001
send_console_input  Enter                       presses: 2
```

The guest prints the count itself. `read_memory` reads the same number out of its RAM, without asking it.

## What the assistant gets

- `create_vm`, `destroy_vm` and `list_vms`, for ARM64 (`aarch64`) and `x86_64` machines
- `read_console`, `send_console_input` and `wait_for_console_output`
- `pause_vm`, `resume_vm`, `reset_vm` and `shutdown_vm`
- `save_snapshot`, `load_snapshot`, `delete_snapshot` and `list_snapshots`, which need a qcow2 disk
- `read_registers`, `read_memory` and `screenshot`
- `get_vm_status` and `get_vm_info`

Each VM is one QEMU process. The server talks to it over QMP, which is QEMU's own JSON protocol on a Unix socket, and the guest's serial port is wired to the process's input and output.

## What it can touch on your machine

It runs QEMU as you. All VMs end when the server does, even if something kills it.

It opens kernels and disk images from one folder, the one in `VM_FILES_DIR`, or the one it was started in. It never writes to them. A disk image can point at other files underneath it, and those have to be in the folder too. The reason is that the assistant can read back anything that gets loaded into a guest.

A guest has no network unless the assistant asks for it. With it on, the guest can reach the internet, and also whatever is listening on your computer's localhost.

Some small kernels, AEOS included, use semihosting to read files. It lets the guest open any of your files and run commands as you, so the server refuses it until you set `ALLOW_SEMIHOSTING=true`. Only do that for a kernel you trust.

There's an HTTP mode for running it on another machine. It only listens on localhost, turns away requests that come from web pages, and won't start on an open address without a token.

## What it doesn't do yet

- Snapshots go away with the VM. They live in the temporary file that catches the guest's disk writes.
- It knows two machines, QEMU's `virt` with a Cortex-A53 and its `pc`.
- It isn't a terminal. A program that redraws the whole screen, like a text editor, comes back as a pile of rows.
- The tests only run on Linux, so I'm less sure about macOS.

MIT licensed. The settings are in [docs/setup.md](docs/setup.md).
