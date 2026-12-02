import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

/** Security scan F19: making the documents is limited, so it cannot be used to stall the server. */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;

maybe("F19: template making is limited", () => {
  let app: FastifyInstance;
  let h: Record<string, string> = {};
  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp(); await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "keeper", name: "Keeper", email: "keeper@example.test", password: "correct-horse-battery-staple" } });
    const set = [boot.headers["set-cookie"] ?? []].flat() as string[];
    const sid = /offset_sid=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    const csrf = /offset_csrf=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    h = { cookie: `offset_sid=${sid}; offset_csrf=${csrf}` };
  }, 60_000);
  afterAll(async () => { await app?.close(); await pool.end(); }, 60_000);

  it("answers the first requests, then says to slow down", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 34; i++) codes.push((await app.inject({ url: "/api/v1/templates", headers: h })).statusCode);
    expect(codes[0]).toBe(200);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(codes.filter((c) => c === 200).length).toBeLessThanOrEqual(30);
  }, 120_000);
});
