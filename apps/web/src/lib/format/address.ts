export function shortAddress(addr: string, chars = 4): string {
  if (!addr || addr.length < 2 + chars * 2) return addr;
  return `${addr.slice(0, 2 + chars)}…${addr.slice(-chars)}`;
}
