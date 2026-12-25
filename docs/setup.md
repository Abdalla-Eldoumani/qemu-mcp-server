# Setup

Every setting is an environment variable, and all of them are optional. In an MCP client they go in the `env` block next to `command`.

| Variable | Default | What it does |
|----------|---------|--------------|
| `VM_FILES_DIR` | the folder the server starts in | The only folder it opens kernels and disk images from. When a client starts it in `/`, as some do, nothing is allowed until you set this |
| `ALLOW_SEMIHOSTING` | `false` | Lets `create_vm` turn on semihosting, which gives the guest your files and a shell |
| `MAX_VMS` | 10 | How many VMs can run together |
| `QEMU_BINARY_DIR` | | Where the QEMU programs are, when they aren't on the `PATH` |
| `VM_TEMP_DIR` | the system's temp folder | Where the QMP sockets go |
| `QMP_TIMEOUT_MS` | 30000 | How long one QEMU command may take. Raise it if snapshots of a big guest time out |
| `CONSOLE_BUFFER_LINES` | 1000 | How many console rows it keeps for each VM |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. Logs go to stderr |
| `TRANSPORT` | `stdio` | `http` turns on the HTTP mode |
| `HTTP_HOST` | `127.0.0.1` | The address the HTTP mode listens on |
| `HTTP_PORT` | 3000 | Its port |
| `HTTP_TOKEN` | | What clients have to send as `Authorization: Bearer ...`. At least 16 characters, and required when `HTTP_HOST` isn't this computer |

## A disk for snapshots

Snapshots are kept with the VM's disk, so a VM without one can't take any. An empty disk is enough.

```bash
qemu-img create -f qcow2 blank.qcow2 64M
```

The server doesn't write to it. Whatever the guest writes, and the snapshots, go to a temporary file that's gone when the VM is.

## Running it on another machine

Start it there in HTTP mode, and leave it on localhost.

```bash
TRANSPORT=http VM_FILES_DIR=~/vms npx -y github:Abdalla-Eldoumani/qemu-mcp-server
```

Then forward the port with `ssh -L 3000:localhost:3000 that-machine` and connect your client to `http://localhost:3000/mcp`. SSH does the encryption and decides who gets in.

If you can't use SSH, set `HTTP_HOST` to the address to listen on and `HTTP_TOKEN` to something like the output of `openssl rand -hex 32`. The server speaks plain HTTP, so put it behind something that does TLS, or anyone on the way can read the token.

## Windows

QMP needs Unix sockets, so the server runs inside WSL.

```bash
wsl --install                                                     # in PowerShell, once
sudo apt install qemu-system-arm qemu-system-x86 qemu-utils       # the rest inside WSL
git clone https://github.com/Abdalla-Eldoumani/qemu-mcp-server
cd qemu-mcp-server && npm ci && npm run build
```

Then point your client at it. Variables from the Windows side don't get through, so they go in the arguments.

```json
{
  "mcpServers": {
    "qemu": {
      "command": "wsl",
      "args": ["env", "VM_FILES_DIR=/home/you/vms", "node", "/home/you/qemu-mcp-server/dist/index.js"]
    }
  }
}
```

If WSL can't find `node`, use its full path, which `which node` prints.
