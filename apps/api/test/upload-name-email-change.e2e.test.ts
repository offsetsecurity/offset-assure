import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { safeFileName } from "../src/lib/files.js";
import { issueTemporaryPassword } from "../src/auth/temporary.js";

/**
 * Security scan, Nov 2026:
 *  F18  a file name must not carry characters that reorder the text.
 *  F15  changing a person's email spends the invitation sent to the old one.
 */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;

describe("F18: file names", () => {
  it("drops the reordering characters and the C1 controls", () => {
    expect(safeFileName("Q3-audit\u202Efdp.exe")).toBe("Q3-auditfdp.exe");
    expect(safeFileName("a\u202Db\u2066c\u2069d\u0085e.txt")).toBe("abcde.txt");
  });
  it("keeps ordinary names, including Arabic", () => {
    expect(safeFileName("تقرير 2026.pdf")).toBe("تقرير 2026.pdf");
    expect(safeFileName("report v1.2.docx")).toBe("report v1.2.docx");
  });
});

maybe("F15: changing the email spends outstanding one-time passwords", () => {
  let app: FastifyInstance;
  let h: Record<string, string> = {};
  const unspent = async (id: string) =>
    (await query<{ n: number }>("select count(*) as n from password_resets where user_id = $1 and used_at is null", [id])).rows[0]!.n;

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "password_resets", "users"]) await query(`delete from ${t}`);
    app = await buildApp(); await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "keeper", name: "Keeper", email: "keeper@example.test", password: "correct-horse-battery-staple" } });
    const set = [boot.headers["set-cookie"] ?? []].flat() as string[];
    const sid = /offset_sid=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    const csrf = /offset_csrf=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    h = { cookie: `offset_sid=${sid}; offset_csrf=${csrf}`, "x-csrf-token": csrf };
  }, 60_000);
  afterAll(async () => { await app?.close(); await pool.end(); });

  const person = async (username: string): Promise<string> => {
    const res = await app.inject({ method: "POST", url: "/api/v1/users", headers: h,
      payload: { username, name: username, email: `${username}@exampel.test`, role: "admin", password: "another-long-password-here" } });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().user.id as string;
  };
  const patch = (id: string, payload: Record<string, unknown>) =>
    app.inject({ method: "PATCH", url: `/api/v1/users/${id}`, headers: h, payload });

  it("spends them when the address changes", async () => {
    const id = await person("alice");
    await issueTemporaryPassword(id, null, "invite");
    expect(await unspent(id)).toBe(1);
    expect((await patch(id, { email: "alice@example.test" })).statusCode).toBe(200);
    expect(await unspent(id)).toBe(0);
  });

  it("leaves them alone when something else changes", async () => {
    const id = await person("bob");
    await issueTemporaryPassword(id, null, "invite");
    expect((await patch(id, { name: "Bob B" })).statusCode).toBe(200);
    expect((await patch(id, { email: "BOB@exampel.test" })).statusCode).toBe(200); // same address, other case
    expect(await unspent(id)).toBe(1);
  });

  it("spends them when the account is switched off", async () => {
    const id = await person("carol");
    await issueTemporaryPassword(id, null, "invite");
    expect((await patch(id, { disabled: true })).statusCode).toBe(200);
    expect(await unspent(id)).toBe(0);
  });
});
