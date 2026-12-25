export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  log(level: LogLevel, message: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

/**
 * Structured JSON logs. On Cloudflare these are indexed by Workers Logs (observability is enabled
 * in wrangler.jsonc), so every field (run_id, event, tool, duration_ms...) is queryable.
 */
export function createConsoleLogger(base: Record<string, unknown> = {}): Logger {
  return {
    log(level, message, fields) {
      const line = JSON.stringify({ level, message, ts: new Date().toISOString(), ...base, ...fields });
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    },
    child(fields) {
      return createConsoleLogger({ ...base, ...fields });
    },
  };
}

export const silentLogger: Logger = {
  log() {},
  child() {
    return silentLogger;
  },
};
