import { randomBytes, timingSafeEqual } from "node:crypto";
import { config, isLoopbackHost } from "../config.js";

/**
 * A code the first administrator must type, on an install the network can reach.
 *
 * Until somebody creates the first administrator, whoever reaches the page
 * first becomes it. On this machine only (the Windows and Linux installers)
 * that is the person at the keyboard, but a Docker or Railway copy answers the
 * network from its first second, so setup asks for a code that is printed in
 * the server's own log, where only the person who runs the server can read it
 * (security scan F17). It lives in memory and changes at every start.
 */
let code: string | null = null;

/** True when the first administrator must give the code. */
export function setupCodeRequired(): boolean {
  return !isLoopbackHost(config.HOST);
}

export function setupCode(): string {
  // No ambiguous letters or digits, in groups, easy to read out of a log.
  code ??= Array.from(randomBytes(8), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("").replace(/^(.{4})/, "$1-");
  return code;
}

export function setupCodeMatches(given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(given.trim().toUpperCase());
  const b = Buffer.from(setupCode());
  return a.length === b.length && timingSafeEqual(a, b);
}
