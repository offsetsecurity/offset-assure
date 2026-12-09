import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyRegularFile } from "../src/updater/safe-copy.js";

/**
 * The Docker updater restores the database as root into folders the
 * application can write to. A link planted there must not send the copy, or
 * read it, somewhere else. Links need a Linux runner (the updater only runs
 * in a Linux container).
 */
const linux = process.platform !== "win32";

describe.skipIf(!linux)("updater restore copy", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "safe-copy-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("copies a plain file", async () => {
    writeFileSync(join(dir, "backup.db"), "good");
    await copyRegularFile(join(dir, "backup.db"), join(dir, "offset.db.restoring"));
    expect(readFileSync(join(dir, "offset.db.restoring"), "utf8")).toBe("good");
  });

  it("does not write through a link planted at the destination", async () => {
    const host = join(dir, "compose.yaml");
    writeFileSync(host, "real compose");
    writeFileSync(join(dir, "backup.db"), "attacker compose");
    symlinkSync(host, join(dir, "offset.db.restoring"));
    await copyRegularFile(join(dir, "backup.db"), join(dir, "offset.db.restoring"));
    expect(readFileSync(host, "utf8")).toBe("real compose");
    expect(lstatSync(join(dir, "offset.db.restoring")).isSymbolicLink()).toBe(false);
  });

  it("the old copy did write through it (shows the test is real)", async () => {
    const host = join(dir, "compose.yaml");
    writeFileSync(host, "real compose");
    writeFileSync(join(dir, "backup.db"), "attacker compose");
    symlinkSync(host, join(dir, "offset.db.restoring"));
    await copyFile(join(dir, "backup.db"), join(dir, "offset.db.restoring"));
    expect(readFileSync(host, "utf8")).toBe("attacker compose");
  });

  it("refuses a source that is a link", async () => {
    writeFileSync(join(dir, "secret"), "host secret");
    symlinkSync(join(dir, "secret"), join(dir, "backup.db"));
    await expect(copyRegularFile(join(dir, "backup.db"), join(dir, "out"))).rejects.toThrow();
  });
});
