import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";

/**
 * Copies one regular file to a new path, without following a link at either end.
 *
 * The Docker updater runs as root, and the folders it restores the database in
 * belong to the application container. Anything there could be a link put in
 * place by a compromised application, pointing at a file on the host (the
 * install folder's compose.yaml, say). So the source must be a plain file
 * opened as itself, and the destination is removed and then created fresh,
 * failing if anything appears at that path in between.
 */
export async function copyRegularFile(source: string, destination: string): Promise<void> {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const src = await open(source, constants.O_RDONLY | noFollow);
  try {
    if (!(await src.stat()).isFile()) throw new Error(`${source} is not a regular file`);
    // rm removes a link itself, never what it points to.
    await rm(destination, { force: true });
    const dst = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o600);
    try {
      const buf = Buffer.alloc(1 << 20);
      let pos = 0;
      for (;;) {
        const { bytesRead } = await src.read(buf, 0, buf.length, pos);
        if (bytesRead === 0) break;
        await dst.write(buf, 0, bytesRead);
        pos += bytesRead;
      }
      await dst.sync();
    } finally {
      await dst.close();
    }
  } finally {
    await src.close();
  }
}
