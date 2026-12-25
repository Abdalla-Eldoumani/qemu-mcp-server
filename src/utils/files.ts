import { realpathSync, statSync } from "node:fs";
import path from "node:path";

function isInside(file: string, dir: string): boolean {
  const relative = path.relative(dir, file);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
}

// Turn a path the caller named into the real path of a file in dir, or say why it can't be used.
// Whatever is loaded as a kernel or a disk can be read back out of the guest's memory.
export function allowedFile(name: string, dir: string): string {
  if (!dir) {
    throw new Error(
      `Can't open ${name}. The server was started in ${process.cwd()}, so there's no project folder to read from. ` +
        `Set VM_FILES_DIR to the folder that holds your kernels and disk images.`
    );
  }
  const outside = new Error(
    `${name} is outside ${dir}, the only folder this server opens kernels and disk images from. ` +
      `Set VM_FILES_DIR to use another one.`
  );
  const wanted = path.resolve(dir, name);
  if (!isInside(wanted, dir)) throw outside;

  let real: string;
  try {
    real = realpathSync(wanted);
  } catch {
    throw new Error(`There's no file at ${wanted}.`);
  }
  if (!isInside(real, realpathSync(dir))) throw outside;
  if (!statSync(real).isFile()) throw new Error(`${wanted} isn't a regular file.`);
  return real;
}
