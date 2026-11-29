import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { resetAddressLimits, ADDRESS_MAX_FAILED } from "../src/auth/address-limit.js";
import { resetTrustedFailures } from "../src/auth/device.js";

/**
 * Security scan F7 (Nov 2026): wrong guesses sent all at once must count one
 * by one, against the account's lockout and the address's limit alike.
 */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;
const PASSWORD = "correct-horse-battery-staple";

maybe("F7: parallel wrong sign-ins are each counted", () => {
  let app: FastifyInstance;
  let cookie = "";
  let csrf = "";

  const make = async (username: string) => {
    const res = await app.inject({
      method: "POST", url: "/api/v1/users", headers: { cookie, "x-csrf-token": csrf },
      payload: { username, name: `Parallel ${username}`, email: `${username}@example.test`, role: "contributor", password: PASSWORD },
    });
    expect(res.statusCode, res.body).toBe(201);
  };
  const guess = (username: string, password: string, ip = "203.0.113.7") =>
    app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress: ip, payload: { username, password } });

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    const boot = await app.inject({
      method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "keeper", name: "The Keeper", email: "keeper@example.test", password: PASSWORD },
    });
    expect(boot.statusCode).toBe(201);
    const set = [boot.headers["set-cookie"] ?? []].flat() as string[];
    const sid = /offset_sid=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    csrf = /offset_csrf=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    cookie = `offset_sid=${sid}; offset_csrf=${csrf}`;
    await make("parallel-one");
    for (let i = 0; i < 30; i++) await make(`parallel-many-${i}`);
  });

  afterAll(async () => {
    await app?.close();
    await pool.end?.();
  });

  it("locks the account after five, even when ten arrive together", async () => {
    resetAddressLimits(); resetTrustedFailures();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => guess("parallel-one", `wrong-guess-number-${i}`)));
    expect(results.every((r) => r.statusCode === 401)).toBe(true);
    const { rows } = await query<{ failed_logins: number; locked_until: string | null }>(
      "select failed_logins, locked_until from users where username = $1", ["parallel-one"]);
    expect(rows[0]?.failed_logins).toBeGreaterThanOrEqual(5);
    expect(rows[0]?.locked_until).not.toBeNull();
  });

  it("lets an address check no more than its limit, even all at once", async () => {
    resetAddressLimits(); resetTrustedFailures();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => guess(`parallel-many-${i}`, "a-wrong-password-entirely", "198.51.100.9")),
    );
    const checked = results.filter((r) => r.statusCode === 401).length;
    const refused = results.filter((r) => r.statusCode === 429).length;
    expect(checked).toBeLessThanOrEqual(ADDRESS_MAX_FAILED);
    expect(checked + refused).toBe(30);
  });

  it("still signs in with the right password", async () => {
    resetAddressLimits(); resetTrustedFailures();
    const ok = await guess("keeper", PASSWORD, "192.0.2.50");
    expect(ok.statusCode).toBe(200);
  });
});
