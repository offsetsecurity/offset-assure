import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { setupCode } from "../src/auth/setup-code.js";

/** Security scan F17: on a network install the first administrator needs the code from the log. */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;
const mutable = config as { HOST: string };
const who = { username: "first", name: "First", email: "first@example.test", password: "correct-horse-battery-staple" };

maybe("F17: setup code", () => {
  let app: FastifyInstance;
  const original = config.HOST;
  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp(); await app.ready();
  }, 60_000);
  afterAll(async () => { mutable.HOST = original; await app?.close(); await pool.end(); });

  const post = (extra: Record<string, unknown> = {}) =>
    app.inject({ method: "POST", url: "/api/v1/auth/bootstrap", payload: { ...who, ...extra } });

  it("is not asked for when only this machine can reach it", async () => {
    mutable.HOST = "127.0.0.1";
    expect((await app.inject({ url: "/api/v1/auth/bootstrap" })).json()).toEqual({ needsBootstrap: true, needsSetupCode: false });
  });

  it("is asked for on a network install, and a wrong or missing one is refused", async () => {
    mutable.HOST = "0.0.0.0";
    expect((await app.inject({ url: "/api/v1/auth/bootstrap" })).json()).toEqual({ needsBootstrap: true, needsSetupCode: true });
    expect((await post()).statusCode).toBe(403);
    expect((await post({ setupCode: "WRNG-CODE" })).statusCode).toBe(403);
    expect((await query<{ n: number }>("select count(*) as n from users")).rows[0]!.n).toBe(0);
  });

  it("accepts the right one, in any case, once", async () => {
    mutable.HOST = "0.0.0.0";
    const ok = await post({ setupCode: setupCode().toLowerCase() });
    expect(ok.statusCode).toBe(201);
    expect((await post({ setupCode: setupCode() })).statusCode).toBe(409);
    expect((await app.inject({ url: "/api/v1/auth/bootstrap" })).json().needsSetupCode).toBe(false);
  });
});
