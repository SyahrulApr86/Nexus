/**
 * Whether the server can be reached. The network state (expo-network, through TanStack Query's
 * onlineManager) says when there is no connection at all; a request that fails without an answer
 * says the server is unreachable even on a connection (captive Wi-Fi, a server that is down).
 * While unreachable, a cheap request probes every PROBE_MS; any answer, even a 401, counts.
 */
export const PROBE_MS = 15_000;

export type Network = {
  isOnline: () => boolean;
  subscribe: (fn: (online: boolean) => void) => () => void;
};

export class Connectivity {
  private unreachable = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(online: boolean) => void>();
  private unsubscribe: () => void;

  constructor(
    private network: Network,
    private probe: () => Promise<unknown>,
  ) {
    this.unsubscribe = network.subscribe((online) => {
      if (online) void this.check();
      else this.emit();
    });
  }

  isOnline = () => this.network.isOnline() && !this.unreachable;

  subscribe(fn: (online: boolean) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** A request failed without an answer. */
  markUnreachable() {
    if (!this.unreachable) {
      this.unreachable = true;
      this.emit();
    }
    this.timer ??= setInterval(() => void this.check(), PROBE_MS);
  }

  /** A request got an answer. */
  markReachable() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.unreachable) return;
    this.unreachable = false;
    this.emit();
  }

  /** Probe the server now. */
  async check(): Promise<boolean> {
    if (!this.network.isOnline()) return false;
    try {
      await this.probe();
      this.markReachable();
      return true;
    } catch (e) {
      const status = typeof e === "object" && e !== null ? (e as { status?: unknown }).status : undefined;
      if (typeof status === "number" && status > 0) {
        this.markReachable();
        return true;
      }
      this.markUnreachable();
      return false;
    }
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribe();
    this.listeners.clear();
  }

  private emit() {
    const online = this.isOnline();
    this.listeners.forEach((l) => l(online));
  }
}
