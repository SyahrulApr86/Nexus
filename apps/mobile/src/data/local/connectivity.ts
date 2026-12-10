/**
 * Whether the server can be reached. The network state (expo-network, through TanStack Query's
 * onlineManager) says when there is no connection at all; a request that fails without an answer
 * says the server is unreachable even on a connection (captive Wi-Fi, a server that is down).
 * While unreachable, a cheap request probes every PROBE_MS; any answer, even a 401, counts.
 * Listeners hear every change of isOnline(), including the network coming back with the server
 * reachable all along (the outbox replays on that).
 */
export const PROBE_MS = 15_000;
/** A probe that has not answered by then counts as no answer (a request sent while the network was
 * still coming up can hang). */
export const PROBE_TIMEOUT_MS = 10_000;

export type Network = {
  isOnline: () => boolean;
  subscribe: (fn: (online: boolean) => void) => () => void;
};

export class Connectivity {
  private unreachable = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(online: boolean) => void>();
  private unsubscribe: () => void;
  private checking: Promise<boolean> | null = null;
  private last: boolean;

  constructor(
    private network: Network,
    private probe: () => Promise<unknown>,
  ) {
    this.last = this.isOnline();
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
    this.unreachable = true;
    this.timer ??= setInterval(() => void this.check(), PROBE_MS);
    this.emit();
  }

  /** A request got an answer. */
  markReachable() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unreachable = false;
    this.emit();
  }

  /** Probe the server now (one probe at a time). */
  check(): Promise<boolean> {
    this.checking ??= this.runCheck().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async runCheck(): Promise<boolean> {
    if (!this.network.isOnline()) {
      this.emit();
      return false;
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.probe(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error("timeout")), PROBE_TIMEOUT_MS);
        }),
      ]);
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
    } finally {
      clearTimeout(timeout);
    }
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribe();
    this.listeners.clear();
  }

  /** Tells listeners when isOnline() changed since they last heard. */
  private emit() {
    const online = this.isOnline();
    if (online === this.last) return;
    this.last = online;
    this.listeners.forEach((l) => l(online));
  }
}
