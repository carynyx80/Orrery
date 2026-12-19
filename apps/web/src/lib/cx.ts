/** Server-safe className joiner (components/ui is a client module). */
export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}
