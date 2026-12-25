import { DurableObject } from 'cloudflare:workers';
import { createConsoleLogger } from './harness/logger';
import { createServices, type AppEnv } from './services';

const MAX_ALARM_RETRIES = 3;

/**
 * One Durable Object per run. It drives the harness one step per alarm, which gives us:
 * - execution decoupled from the HTTP request that created the run (the browser can close),
 * - a single writer per run (no two steps of the same run ever execute concurrently),
 * - automatic platform retries with backoff when a step throws (e.g. a transient D1 error).
 * All agent state lives in D1; the object only remembers which run it owns.
 */
export class RunExecutor extends DurableObject<AppEnv> {
  async schedule(runId: string): Promise<void> {
    await this.ctx.storage.put('runId', runId);
    await this.ctx.storage.setAlarm(Date.now());
  }

  override async alarm(info?: AlarmInvocationInfo): Promise<void> {
    const runId = await this.ctx.storage.get<string>('runId');
    if (!runId) return;
    const logger = createConsoleLogger({ service: 'agent-harness', component: 'executor', run_id: runId });
    const { harness } = createServices(this.env, logger);
    try {
      const outcome = await harness.step(runId);
      if (outcome === 'continue') await this.ctx.storage.setAlarm(Date.now());
    } catch (err) {
      const retryCount = info?.retryCount ?? 0;
      logger.log('error', 'Step threw an unexpected error', { error: String(err), retry_count: retryCount });
      if (retryCount >= MAX_ALARM_RETRIES) {
        await harness.failRun(runId, 'EXECUTOR_ERROR', `Step failed after ${retryCount + 1} attempts: ${String(err)}`);
        return;
      }
      throw err;
    }
  }
}
