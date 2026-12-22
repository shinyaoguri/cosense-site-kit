import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

// Write-then-rename so an interrupted build can't leave a truncated file
// behind (rename within a directory is atomic on POSIX).
export async function writeAtomic(path: string, body: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, body);
  await rename(tmp, path);
}
