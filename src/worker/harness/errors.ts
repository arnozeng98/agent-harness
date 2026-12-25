// Error taxonomy used by the harness to decide between retrying, reporting back to the LLM,
// or failing the run.

export class HarnessError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** Raised by a tool when the upstream system failed in a way that may succeed on retry. */
export class TransientToolError extends HarnessError {
  constructor(message: string, details?: unknown) {
    super('TOOL_TRANSIENT', message, true, details);
  }
}

/** Raised by a tool for errors that will not go away on retry (not found, bad request, ...). */
export class ToolExecutionError extends HarnessError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, false, details);
  }
}

export class TimeoutError extends HarnessError {
  constructor(what: string, timeoutMs: number) {
    super('TIMEOUT', `${what} timed out after ${timeoutMs}ms`, true, { timeoutMs });
  }
}

export class ValidationError extends HarnessError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, false, details);
  }
}

/** The LLM provider responded with something that does not match the expected schema. */
export class MalformedLLMResponseError extends HarnessError {
  constructor(message: string, details?: unknown) {
    super('LLM_MALFORMED_RESPONSE', message, true, details);
  }
}

export class LLMRequestError extends HarnessError {
  constructor(
    message: string,
    readonly status: number | null,
    retryable: boolean,
    details?: unknown,
  ) {
    super(status === null ? 'LLM_NETWORK_ERROR' : `LLM_HTTP_${status}`, message, retryable, details);
  }
}

export class NotFoundError extends HarnessError {
  constructor(message: string) {
    super('NOT_FOUND', message, false);
  }
}

export class ConflictError extends HarnessError {
  constructor(message: string, details?: unknown) {
    super('CONFLICT', message, false, details);
  }
}

export function toHarnessError(err: unknown): HarnessError {
  if (err instanceof HarnessError) return err;
  if (err instanceof Error) return new HarnessError('INTERNAL_ERROR', err.message, false);
  return new HarnessError('INTERNAL_ERROR', String(err), false);
}
