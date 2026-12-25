import { TimeoutError, toHarnessError, type HarnessError } from './errors';

export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `fn` with an AbortSignal that fires after `timeoutMs`. The returned promise rejects with
 * TimeoutError even if `fn` ignores the signal, so a hung dependency cannot stall the loop.
 */
export async function withTimeout<T>(
  label: string,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new TimeoutError(label, timeoutMs);
      controller.abort(err);
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([fn(controller.signal), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  sleep: Sleep;
  onAttemptFailed?: (info: { attempt: number; error: HarnessError; willRetry: boolean; delayMs: number }) => Promise<void> | void;
}

/** Retries retryable HarnessErrors with exponential backoff (base, 2x base, 4x base...). */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<{ value: T; attempts: number }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return { value: await fn(attempt), attempts: attempt };
    } catch (raw) {
      const error = toHarnessError(raw);
      const willRetry = error.retryable && attempt <= opts.maxRetries;
      const delayMs = willRetry ? opts.baseDelayMs * 2 ** (attempt - 1) : 0;
      await opts.onAttemptFailed?.({ attempt, error, willRetry, delayMs });
      if (!willRetry) throw error;
      await opts.sleep(delayMs);
    }
  }
}
