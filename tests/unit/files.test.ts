// Tests for the rule on which files a VM may be given.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allowedFile } from "../../src/utils/files.js";

describe("allowedFile", () => {
  let top: string;
  let dir: string;

  beforeAll(() => {
    top = realpathSync(mkdtempSync(path.join(os.tmpdir(), "allowed-")));
    dir = path.join(top, "vms");
    mkdirSync(path.join(dir, "old"), { recursive: true });
    mkdirSync(path.join(top, "vms-private"));
    writeFileSync(path.join(dir, "kernel.elf"), "");
    writeFileSync(path.join(top, "id_rsa"), "");
    writeFileSync(path.join(top, "vms-private", "disk.qcow2"), "");
    symlinkSync(path.join(top, "id_rsa"), path.join(dir, "innocent.img"));
    symlinkSync(dir, path.join(top, "shortcut"));
  });

  afterAll(() => rmSync(top, { recursive: true }));

  it("opens a file in the folder by its name or its whole path", () => {
    const kernel = path.join(dir, "kernel.elf");
    expect(allowedFile("kernel.elf", dir)).toBe(kernel);
    expect(allowedFile(kernel, dir)).toBe(kernel);
    expect(allowedFile("kernel.elf", path.join(top, "shortcut"))).toBe(kernel);
  });

  it.each(["../id_rsa", "/etc/passwd", "old/../../id_rsa", "../vms-private/disk.qcow2", "innocent.img"])(
    "refuses %s, which is outside it",
    (name) => {
      expect(() => allowedFile(name, dir)).toThrow(/is outside/);
    },
  );

  it("refuses folders, missing files, and everything when no folder is allowed", () => {
    expect(() => allowedFile("old", dir)).toThrow(/isn't a regular file/);
    expect(() => allowedFile("typo.elf", dir)).toThrow(/There's no file/);
    expect(() => allowedFile("/etc/hostname", "")).toThrow(/Set VM_FILES_DIR/);
  });
});
