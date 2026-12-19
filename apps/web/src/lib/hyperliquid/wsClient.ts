/**
 * Hyperliquid WebSocket client (wss://api.hyperliquid.xyz/ws): ref-counted subscriptions,
 * 30s heartbeat ping with stale-connection detection, and exponential reconnect with jitter.
 */
import { HL_WS_URL } from "./info";

export type HlSubscription =
  | { type: "l2Book"; coin: string; nSigFigs?: number | null }
  | { type: "trades"; coin: string }
  | { type: "candle"; coin: string; interval: string }
  | { type: "activeAssetCtx"; coin: string }
  | { type: "webData2"; user: string }
  | { type: "allMids"; dex?: string };

export type WsStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";

type Listener = (data: unknown) => void;

interface Entry {
  sub: HlSubscription;
  listeners: Set<Listener>;
}

const PING_MS = 30_000;
const STALE_MS = 65_000;
const MAX_BACKOFF_MS = 30_000;

function keyOf(sub: HlSubscription): string {
  switch (sub.type) {
    case "l2Book":
      return `l2Book:${sub.coin}:${sub.nSigFigs ?? ""}`;
    case "trades":
    case "activeAssetCtx":
      return `${sub.type}:${sub.coin}`;
    case "candle":
      return `candle:${sub.coin}:${sub.interval}`;
    case "webData2":
      return `webData2:${sub.user.toLowerCase()}`;
    case "allMids":
      return `allMids:${sub.dex ?? ""}`;
  }
}

/** Derives the routing key for an incoming message so it reaches the right listeners. */
function routeOf(channel: string, data: unknown): string[] {
  const d = data as Record<string, unknown> | Array<Record<string, unknown>>;
  switch (channel) {
    case "l2Book": {
      const coin = (d as Record<string, unknown>).coin as string;
      return [`l2Book:${coin}:`];
    }
    case "trades": {
      const first = Array.isArray(d) ? d[0] : undefined;
      return first ? [`trades:${first.coin as string}`] : [];
    }
    case "candle": {
      const c = d as Record<string, unknown>;
      return [`candle:${c.s as string}:${c.i as string}`];
    }
    case "activeAssetCtx":
      return [`activeAssetCtx:${(d as Record<string, unknown>).coin as string}`];
    case "webData2": {
      const u = (d as Record<string, unknown>).user as string | undefined;
      return u ? [`webData2:${u.toLowerCase()}`] : [];
    }
    case "allMids":
      return ["allMids:"];
    default:
      return [];
  }
}

class HyperliquidWs {
  private ws: WebSocket | null = null;
  private entries = new Map<string, Entry>();
  private statusListeners = new Set<(s: WsStatus) => void>();
  private status: WsStatus = "idle";
  private attempts = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  getStatus(): WsStatus {
    return this.status;
  }

  onStatus(fn: (s: WsStatus) => void): () => void {
    this.statusListeners.add(fn);
    fn(this.status);
    return () => this.statusListeners.delete(fn);
  }

  private setStatus(s: WsStatus) {
    this.status = s;
    this.statusListeners.forEach((fn) => fn(s));
  }

  subscribe(sub: HlSubscription, listener: Listener): () => void {
    const key = keyOf(sub);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { sub, listeners: new Set() };
      this.entries.set(key, entry);
      this.send({ method: "subscribe", subscription: sub });
    }
    entry.listeners.add(listener);
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    this.ensure();
    return () => {
      const e = this.entries.get(key);
      if (!e) return;
      e.listeners.delete(listener);
      if (e.listeners.size === 0) {
        this.entries.delete(key);
        this.send({ method: "unsubscribe", subscription: e.sub });
      }
      if (this.entries.size === 0) this.scheduleIdleClose();
    };
  }

  /** Forces an immediate reconnect (used by "Retry" buttons). */
  reconnect() {
    this.attempts = 0;
    this.teardown();
    this.open();
  }

  private scheduleIdleClose() {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      if (this.entries.size === 0) {
        this.teardown();
        this.setStatus("idle");
      }
    }, 10_000);
  }

  private ensure() {
    if (typeof window === "undefined") return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    if (this.reconnectTimer) return;
    this.open();
  }

  private open() {
    if (typeof window === "undefined") return;
    this.setStatus(this.attempts === 0 ? "connecting" : "reconnecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(HL_WS_URL);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.lastMessageAt = Date.now();
      this.setStatus("open");
      for (const e of this.entries.values()) this.send({ method: "subscribe", subscription: e.sub });
      this.startHeartbeat();
    };
    ws.onmessage = (ev) => {
      this.lastMessageAt = Date.now();
      let msg: { channel?: string; data?: unknown };
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
      } catch {
        return;
      }
      if (!msg.channel || msg.channel === "pong" || msg.channel === "subscriptionResponse") return;
      for (const key of routeOf(msg.channel, msg.data)) {
        const direct = this.entries.get(key);
        if (direct) direct.listeners.forEach((l) => l(msg.data));
        // l2Book with nSigFigs aggregation routes by coin prefix.
        if (msg.channel === "l2Book") {
          for (const [k, e] of this.entries) if (k !== key && k.startsWith(key)) e.listeners.forEach((l) => l(msg.data));
        }
      }
    };
    ws.onclose = () => {
      this.stopHeartbeat();
      if (this.ws === ws) this.ws = null;
      if (this.entries.size > 0) this.scheduleReconnect();
      else this.setStatus("closed");
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* socket already closed */
      }
    };
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.attempts);
    const delay = base / 2 + Math.random() * (base / 2);
    this.attempts += 1;
    this.setStatus("reconnecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastMessageAt > STALE_MS) {
        this.ws?.close();
        return;
      }
      this.send({ method: "ping" });
    }, PING_MS);
  }

  private stopHeartbeat() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private teardown() {
    this.stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  }

  private send(payload: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }
}

let singleton: HyperliquidWs | null = null;
export function hlWs(): HyperliquidWs {
  singleton ??= new HyperliquidWs();
  return singleton;
}
