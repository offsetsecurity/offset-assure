import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A throwaway certificate for the test mail servers.
 *
 * Mail is always sent encrypted, so a test server has to offer encryption. The
 * certificate is made fresh each run and never kept: nothing secret is stored
 * in the repository.
 */
let made: { key: string; cert: string } | null = null;

export function smtpTlsOptions(): { key: string; cert: string } {
  if (made) return made;
  const dir = mkdtempSync(join(tmpdir(), "smtp-tls-"));
  const key = join(dir, "k.pem");
  const cert = join(dir, "c.pem");
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=127.0.0.1"],
    { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" } },
  );
  made = { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  return made;
}
