import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { envFiles } from "../src/config.js";

/**
 * An installed copy must read only the settings file in its own data folder,
 * never one two folders up (on Windows that is C:\ProgramData, which any local
 * user can write to).
 */
describe("which settings files are read", () => {
  const data = resolve("/ProgramData/Offset Security/Offset Assure");

  for (const kind of ["windows", "linux", "docker"]) {
    it(`an installed copy (${kind}) reads only its own .env`, () => {
      expect(envFiles(kind, data)).toEqual([resolve(data, ".env")]);
    });
  }

  it("development still reads the repository's .env first", () => {
    const api = resolve("/repo/apps/api");
    expect(envFiles(undefined, api)).toEqual([resolve("/repo/.env"), resolve(api, ".env")]);
    expect(envFiles("none", api)).toEqual([resolve("/repo/.env"), resolve(api, ".env")]);
  });
});
