import { configSchema, type ServerConfig } from "./schema.js";
import { statSync } from "fs";
import os from "os";
import path from "path";

// Load config from env vars and validate.
export function loadConfig(): ServerConfig {
  const raw = {
    transport: process.env.TRANSPORT,
    httpHost: process.env.HTTP_HOST,
    httpPort: process.env.HTTP_PORT,
    httpToken: process.env.HTTP_TOKEN,
    qemuBinaryDir: process.env.QEMU_BINARY_DIR,
    vmTempDir: process.env.VM_TEMP_DIR,
    vmFilesDir: process.env.VM_FILES_DIR,
    allowSemihosting: process.env.ALLOW_SEMIHOSTING,
    maxVms: process.env.MAX_VMS,
    qmpTimeoutMs: process.env.QMP_TIMEOUT_MS,
    consoleBufferLines: process.env.CONSOLE_BUFFER_LINES,
    logLevel: process.env.LOG_LEVEL,
  };

  // Strip undefined values so Zod defaults apply.
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined && value !== "") {
      cleaned[key] = value;
    }
  }

  const result = configSchema.safeParse(cleaned);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${String(i.path[0]).replace(/[A-Z]/g, "_$&").toUpperCase()}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid configuration:\n${issues}`);
  }

  const config = result.data;

  // Apply os.tmpdir() default if vmTempDir is empty.
  if (!config.vmTempDir) {
    config.vmTempDir = os.tmpdir();
  }

  if (config.vmFilesDir) {
    config.vmFilesDir = path.resolve(config.vmFilesDir);
    if (!statSync(config.vmFilesDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Invalid configuration:\n  VM_FILES_DIR: ${config.vmFilesDir} isn't a folder`);
    }
  } else if (process.cwd() !== path.parse(process.cwd()).root) {
    // Some clients start servers in "/". That isn't anyone saying the whole disk is fine, so it stays empty.
    config.vmFilesDir = process.cwd();
  }

  return config;
}

// Singleton config instance. Loaded on first access.
let _config: ServerConfig | null = null;

// Return the singleton config, loading it on first call.
export function getConfig(): ServerConfig {
  if (!_config) {
    _config = loadConfig();
  }
  return _config;
}

// Reset config singleton (for testing).
export function resetConfig(): void {
  _config = null;
}
