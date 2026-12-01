import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

/** Security scan F16: the password page must not allow endless guesses. */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;
const PW = "correct-horse-battery-staple";

maybe("F16: guesses of the current password", () => {
  let app: FastifyInstance;
  let h: Record<string, string> = {};
  const hdr = (res: { headers: Record<string, unknown> }) => {
    const set = [res.headers["set-cookie"] ?? []].flat() as string[];
    const sid = /offset_sid=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    const csrf = /offset_csrf=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    return { cookie: `offset_sid=${sid}; offset_csrf=${csrf}`, "x-csrf-token": csrf };
  };
  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp(); await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "keeper", name: "Keeper", email: "keeper@example.test", password: PW } });
    h = hdr(boot);
  }, 60_000);
  afterAll(async () => { await app?.close(); await pool.end(); });

  const guess = (currentPassword: string, headers = h) =>
    app.inject({ method: "POST", url: "/api/v1/auth/password", headers,
      payload: { currentPassword, newPassword: "a-brand-new-long-password" } });

  it("ends the session and locks the account after five wrong guesses, even sent together", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => guess(`wrong-guess-${i}`)));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 400).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(7);

    // The session is gone, and so is the way back in for now.
    expect((await app.inject({ url: "/api/v1/auth/me", headers: h })).statusCode).toBe(401);
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username: "keeper", password: PW } });
    expect(login.statusCode).not.toBe(200);
  });

  it("a right password still works for a person who only slipped once", async () => {
    await query("update users set failed_logins = 0, locked_until = null");
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username: "keeper", password: PW } });
    expect(login.statusCode).toBe(200);
    const mine = hdr(login);
    expect((await guess("one-slip", mine)).statusCode).toBe(400);
    expect((await guess(PW, mine)).statusCode).toBe(200);
  });
});
