/** Weekly points epochs: 7-day windows starting Mondays 00:00 UTC. Epoch 0 starts 1970-01-05T00:00:00Z. */
export const EPOCH_SECONDS = 7 * 86_400;
export const EPOCH_GENESIS_UNIX = 4 * 86_400; // 1970-01-05 (first Monday after the Unix epoch)

export function epochIdAt(date: Date): number {
  return Math.floor((Math.floor(date.getTime() / 1000) - EPOCH_GENESIS_UNIX) / EPOCH_SECONDS);
}

export function epochBounds(epochId: number): { start: Date; end: Date } {
  if (!Number.isInteger(epochId) || epochId < 0) throw new Error(`Invalid epochId ${epochId}`);
  const startSec = EPOCH_GENESIS_UNIX + epochId * EPOCH_SECONDS;
  return { start: new Date(startSec * 1000), end: new Date((startSec + EPOCH_SECONDS) * 1000) };
}
