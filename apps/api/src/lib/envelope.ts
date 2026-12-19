/** `{ ok: true, data }` success envelope (errors are produced by the app error handler). */
export function ok<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

export interface ErrorEnvelope {
  ok: false;
  error: { code: string; message: string };
}
