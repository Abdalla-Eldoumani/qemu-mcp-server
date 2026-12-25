import { z } from "zod";

const LOOPBACK = ["127.0.0.1", "localhost", "::1"];

// Schema for all server configuration values.
export const configSchema = z
  .object({
    transport: z.enum(["stdio", "http"]).default("stdio"),
    httpHost: z.string().default("127.0.0.1"),
    httpPort: z.coerce.number().int().min(1).max(65535).default(3000),
    httpToken: z.string().min(16, "needs at least 16 characters").optional(),
    qemuBinaryDir: z.string().default(""),
    vmTempDir: z.string().default(""), // empty means os.tmpdir()
    vmFilesDir: z.string().default(""), // empty means the folder the server was started in
    allowSemihosting: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
    maxVms: z.coerce.number().int().min(1).max(100).default(10),
    qmpTimeoutMs: z.coerce.number().int().min(1000).max(300000).default(30000),
    consoleBufferLines: z.coerce
      .number()
      .int()
      .min(100)
      .max(100000)
      .default(1000),
    logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
  })
  .refine((c) => LOOPBACK.includes(c.httpHost) || c.httpToken, {
    path: ["httpHost"],
    message: "other machines can reach this address, so set HTTP_TOKEN as well",
  });

export type ServerConfig = z.infer<typeof configSchema>;
