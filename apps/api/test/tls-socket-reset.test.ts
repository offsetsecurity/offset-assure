import { describe, it, expect } from "vitest";
import { connect, type AddressInfo } from "node:net";
import { dualServerFactory } from "../src/tls/server.js";

/**
 * A client that opens a connection and resets it before sending a byte must
 * not crash the server. The raw socket waits for its first byte with no
 * TLS or HTTP server behind it yet, so it needs its own error handler.
 */
describe("HTTPS port: connection reset before the first byte", () => {
  it("does not throw an uncaught error", async () => {
    const server = dualServerFactory({} as never, { idleMs: 5_000, requestMs: 5_000 })(() => {});
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on("uncaughtException", onUncaught);
    try {
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const { port } = server.address() as AddressInfo;
      for (let i = 0; i < 5; i++) {
        await new Promise<void>((resolve) => {
          const c = connect(port, "127.0.0.1", () => {
            setTimeout(() => {
              c.resetAndDestroy();
              resolve();
            }, 50);
          });
          c.on("error", () => {});
        });
      }
      await new Promise((r) => setTimeout(r, 300));
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      server.close();
    }
  });
});
