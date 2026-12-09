import { HttpError } from "./errors.js";

/**
 * Runs heavy jobs one after another, and turns the rest away when too many
 * are already waiting. Report and template making use the server's one thread,
 * so letting many run at once only makes everybody wait (security scan F9, F19).
 */
export function oneAtATime(maxWaiting: number, busyMessage: string): <T>(work: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (waiting >= maxWaiting) throw new HttpError(503, busyMessage);
    waiting += 1;
    const run = chain.then(work, work);
    chain = run.catch(() => {});
    try {
      return await run;
    } finally {
      waiting -= 1;
    }
  };
}
