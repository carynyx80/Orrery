/** In-process status of a periodic background job, surfaced through /v1/health. */
export interface JobStatus {
  name: string;
  intervalMs: number;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  consecutiveFailures: number;
  detail: Record<string, unknown>;
}

export function newJobStatus(name: string, intervalMs: number): JobStatus {
  return { name, intervalMs, lastAttemptAt: null, lastSuccessAt: null, lastError: null, consecutiveFailures: 0, detail: {} };
}

export function ageSeconds(d: Date | null, now: Date = new Date()): number | null {
  return d ? Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000)) : null;
}

export function serializeJob(j: JobStatus, now: Date = new Date()) {
  return {
    name: j.name,
    intervalSec: Math.round(j.intervalMs / 1000),
    lastAttemptAt: j.lastAttemptAt?.toISOString() ?? null,
    lastSuccessAt: j.lastSuccessAt?.toISOString() ?? null,
    ageSec: ageSeconds(j.lastSuccessAt, now),
    lastError: j.lastError,
    consecutiveFailures: j.consecutiveFailures,
    detail: j.detail,
  };
}

/** Runs `fn` now and then every `intervalMs` (no overlap), recording success/failure in `status`. */
export function runPeriodic(
  status: JobStatus,
  fn: () => Promise<Record<string, unknown> | void>,
  log: { error(obj: object, msg: string): void },
): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let current: Promise<void> | null = null;
  const run = async () => {
    status.lastAttemptAt = new Date();
    try {
      const detail = await fn();
      status.lastSuccessAt = new Date();
      status.lastError = null;
      status.consecutiveFailures = 0;
      if (detail) status.detail = detail;
    } catch (err) {
      status.lastError = err instanceof Error ? err.message : String(err);
      status.consecutiveFailures += 1;
      log.error({ job: status.name, err: status.lastError }, "Background job failed");
    }
  };
  const loop = () => {
    if (stopped) return;
    current = run().finally(() => {
      current = null;
      if (!stopped) timer = setTimeout(loop, status.intervalMs);
    });
  };
  loop();
  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (current) await current;
    },
  };
}
