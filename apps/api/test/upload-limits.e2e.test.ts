import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { config } from "../src/config.js";

/** Security scan F14: uploads are limited in number and stop before the disk is full. */
const DB = process.env["E2E_DATABASE_URL"];
const maybe = DB ? describe : describe.skip;

maybe("F14: upload limits", () => {
  let app: FastifyInstance;
  let h: Record<string, string> = {};
  let evidenceId = "";
  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp(); await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "keeper", name: "Keeper", email: "keeper@example.test", password: "correct-horse-battery-staple" } });
    const set = [boot.headers["set-cookie"] ?? []].flat() as string[];
    const sid = /offset_sid=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    const csrf = /offset_csrf=([^;]+)/.exec(set.join(";"))?.[1] ?? "";
    h = { cookie: `offset_sid=${sid}; offset_csrf=${csrf}`, "x-csrf-token": csrf };
    const ev = await app.inject({ method: "POST", url: "/api/v1/evidence", headers: h, payload: { name: "E", type: "Document", owner: "S. Patel" } });
    evidenceId = ev.json().evidence.id;
  }, 60_000);
  afterAll(async () => { (config as { MIN_FREE_DISK_MB: number }).MIN_FREE_DISK_MB = 500; await app?.close(); await pool.end(); });

  const upload = (name: string) => {
    const b = "----x";
    return app.inject({ method: "POST", url: `/api/v1/evidence/${evidenceId}/file`,
      headers: { ...h, "content-type": `multipart/form-data; boundary=${b}` },
      payload: Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\nx\r\n--${b}--\r\n`) });
  };

  it("refuses with a plain message when the disk is nearly full", async () => {
    (config as { MIN_FREE_DISK_MB: number }).MIN_FREE_DISK_MB = 100_000_000; // more than any disk has free
    const res = await upload("a.txt");
    expect(res.statusCode).toBe(507);
    expect(res.json().error).toMatch(/nearly full/i);
    (config as { MIN_FREE_DISK_MB: number }).MIN_FREE_DISK_MB = 500;
  });

  it("slows a flood of uploads down", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 70; i++) codes.push((await upload(`f${i}.txt`)).statusCode);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(codes.filter((c) => c === 201).length).toBeLessThanOrEqual(60);
  });
});
