# Changelog

## 0.2.0

New

- `read_registers`, `read_memory` and `screenshot`
- `create_vm` can turn on a network card, a display and semihosting
- `npm run demo` boots a small guest and takes it back in time

Fixed

- Console output comes back in whole rows. It used to be split wherever a read happened to stop, often after one letter
- `get_vm_info` puts the CPUs and the disks in the right fields
- `wait_for_console_output` no longer matches a prompt from before the last input
- When QEMU doesn't start, the error is what QEMU said, and the VM no longer counts against `MAX_VMS`
- `shutdown_vm` no longer reports a VM as shut down while it's still running
- The tools load in clients that refuse JSON Schema draft 7
- HTTP mode serves more than one client
- `QMP_TIMEOUT_MS` works

Changed

- Kernels and disk images have to be in the folder the server starts in, or the one in `VM_FILES_DIR`
- A guest has no network card unless `create_vm` asks for one
- Every VM ends when the server does, however that happens
- Ctrl-A c on the console goes to the guest. It used to open QEMU's own command line
- HTTP mode listens on localhost, checks `Host` and `Origin`, and needs `HTTP_TOKEN` on any other address
- `dump_memory` is gone. It wrote a file the assistant couldn't read, and `read_memory` answers with the values
- Needs Node 20

## 0.1.1

The version on npm since March 2026.
