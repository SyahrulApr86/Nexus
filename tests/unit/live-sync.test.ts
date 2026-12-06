import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { FULL_REFRESH, mergePlans, parseChange, planRefresh, type RefreshPlan, type VaultChange } from "@/lib/live/change";
import {
  DEBOUNCE_MS,
  HIDDEN_CLOSE_MS,
  MIN_APPLY_GAP_MS,
  POLL_AFTER_FAILURES,
  POLL_MIN_MS,
  RECONNECT_MIN_MS,
  startLiveSync,
} from "@/components/workspace/live/connection";

const V = "11111111-1111-4111-8111-111111111111";
const N1 = "22222222-2222-4222-8222-222222222222";
const N2 = "33333333-3333-4333-8333-333333333333";

const ch = (o: Partial<VaultChange>): VaultChange => ({ vaultId: V, entity: "note", op: "update", id: N1, ...o });

describe("parseChange", () => {
  it("reads a trigger payload", () => {
    expect(parseChange(JSON.stringify({ v: V, e: "note", o: "move", id: N1, p: "B", f: "A", u: 1765100000123 }))).toEqual({
      vaultId: V,
      entity: "note",
      op: "move",
      id: N1,
      path: "B",
      from: "A",
      updatedAt: 1765100000123,
    });
  });
  it("rejects anything else", () => {
    for (const p of ["", "nope", "null", "[]", JSON.stringify({ v: "x", e: "note", o: "insert", id: N1 }), JSON.stringify({ v: V, e: "user", o: "insert", id: N1 }), JSON.stringify({ v: V, e: "note", o: "drop", id: N1 }), JSON.stringify({ v: V, e: "note", o: "insert", id: "1" })])
      expect(parseChange(p)).toBeNull();
  });
});

describe("planRefresh", () => {
  const none = () => false;
  it("skips the echo of this tab's own save, matched by updated_at", () => {
    const mine = (id: string, at: number | undefined) => id === N1 && at === 1000;
    expect(planRefresh([ch({ updatedAt: 1000 })], mine)).toBeNull();
    // Same note, another version: someone else's change.
    expect(planRefresh([ch({ updatedAt: 2000 })], mine)).toEqual({ tree: true, signals: true, notes: [N1] });
  });
  it("still refreshes for this tab's own note when it moved or was deleted", () => {
    expect(planRefresh([ch({ op: "move" })], () => true)).toEqual({ tree: true, signals: true, notes: [N1] });
    expect(planRefresh([ch({ op: "delete" })], () => true)).toEqual({ tree: true, signals: true, notes: [N1] });
  });
  it("maps entities to what they affect", () => {
    expect(planRefresh([ch({ op: "insert" })], none)).toEqual({ tree: true, signals: true, notes: [] });
    expect(planRefresh([ch({ entity: "folder", op: "insert" })], none)).toEqual({ tree: true, signals: false, notes: [] });
    expect(planRefresh([ch({ entity: "bookmark", op: "delete" })], none)).toEqual({ tree: true, signals: false, notes: [] });
    expect(planRefresh([ch({ entity: "attachment", op: "move" })], none)).toEqual({ tree: true, signals: true, notes: [] });
  });
  it("dedupes notes and switches to all past a threshold", () => {
    expect(planRefresh([ch({}), ch({ op: "move" }), ch({ id: N2 })], none)!.notes).toEqual([N1, N2]);
    const many = Array.from({ length: 60 }, (_, i) => ch({ id: `44444444-4444-4444-8444-${String(i).padStart(12, "0")}` }));
    expect(planRefresh(many, none)!.notes).toBe("all");
  });
  it("merges plans", () => {
    expect(mergePlans(null, null)).toBeNull();
    expect(mergePlans({ tree: true, signals: false, notes: [N1] }, { tree: false, signals: true, notes: [N1, N2] })).toEqual({
      tree: true,
      signals: true,
      notes: [N1, N2],
    });
    expect(mergePlans({ tree: false, signals: false, notes: [N1] }, FULL_REFRESH)!.notes).toBe("all");
  });
});

/* ---------------- the connection ---------------- */

class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onerror: ((ev: Event) => void) | null = null;
  closed = false;
  listeners = new Map<string, ((ev: Event) => void)[]>();
  constructor(public url: string) {
    FakeES.all.push(this);
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string, data: unknown = {}) {
    this.readyState = 1;
    for (const fn of this.listeners.get(type) ?? []) fn({ data: JSON.stringify(data) } as MessageEvent);
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.(new Event("error"));
  }
}

describe("startLiveSync", () => {
  let apply: ReturnType<typeof vi.fn<(plan: RefreshPlan) => void>>;
  let visibility: ((hidden: boolean) => void) | null;
  let online: (() => void) | null;
  let stop: () => void;
  const last = () => FakeES.all[FakeES.all.length - 1];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeES.all = [];
    apply = vi.fn<(plan: RefreshPlan) => void>();
    stop = startLiveSync({
      url: "/api/vault/events?vault=x",
      apply,
      ownSave: (id) => id === N2,
      createEventSource: (u) => new FakeES(u) as unknown as EventSource & { onerror: null },
      onVisibility: (fn) => ((visibility = fn), () => (visibility = null)),
      onOnline: (fn) => ((online = fn), () => (online = null)),
      now: () => Date.now(),
    });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("debounces a burst of changes into one apply", () => {
    const es = last();
    es.emit("ready");
    es.emit("changes", { changes: [ch({})] });
    es.emit("changes", { changes: [ch({ entity: "folder", op: "insert" })] });
    es.emit("changes", { changes: [ch({ id: N2 })] }); // own save echo
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ tree: true, signals: true, notes: [N1] });
  });

  it("applies at most once per gap while batches keep coming (a long import)", () => {
    last().emit("ready");
    for (let i = 0; i < 30; i++) {
      last().emit("changes", { changes: [ch({ op: "insert", id: N1 })] });
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(MIN_APPLY_GAP_MS);
    // 3 s of batches every 100 ms: a handful of refreshes, not thirty.
    expect(apply.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(apply.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("does nothing for a first ready, and a full refresh on resync", () => {
    last().emit("ready");
    vi.advanceTimersByTime(DEBOUNCE_MS * 2);
    expect(apply).not.toHaveBeenCalled();
    last().emit("resync", { reason: "overflow" });
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledWith(FULL_REFRESH);
  });

  it("refreshes everything after a dropped stream comes back", () => {
    const es = last();
    es.emit("ready");
    es.fail(false); // the browser reconnects by itself
    es.emit("ready");
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledWith(FULL_REFRESH);
    expect(FakeES.all).toHaveLength(1);
  });

  it("reconnects with backoff after a refused stream, and polls after repeated failures", () => {
    last().fail(true);
    expect(FakeES.all).toHaveLength(1);
    vi.advanceTimersByTime(RECONNECT_MIN_MS);
    expect(FakeES.all).toHaveLength(2);
    for (let i = 1; i < POLL_AFTER_FAILURES - 1; i++) {
      last().fail(true);
      vi.advanceTimersByTime(60_000);
    }
    expect(apply).not.toHaveBeenCalled();
    // One more failure starts polling: a full refresh every so often while the stream is down.
    last().fail(true);
    vi.advanceTimersByTime(POLL_MIN_MS + DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledWith(FULL_REFRESH);
    // Working again: polling stops, one catch-up refresh.
    vi.advanceTimersByTime(60_000);
    apply.mockClear();
    last().emit("ready");
    vi.advanceTimersByTime(MIN_APPLY_GAP_MS);
    expect(apply).toHaveBeenCalledTimes(1);
    apply.mockClear();
    vi.advanceTimersByTime(POLL_MIN_MS * 8);
    expect(apply).not.toHaveBeenCalled();
  });

  it("backs off on the per-user limit", () => {
    last().emit("limit");
    expect(last().closed).toBe(true);
    vi.advanceTimersByTime(RECONNECT_MIN_MS);
    expect(FakeES.all).toHaveLength(2);
  });

  it("closes after a long time hidden and catches up when shown", () => {
    last().emit("ready");
    visibility!(true);
    vi.advanceTimersByTime(HIDDEN_CLOSE_MS - 1);
    expect(last().closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(last().closed).toBe(true);
    visibility!(false);
    expect(FakeES.all).toHaveLength(2);
    last().emit("ready");
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledWith(FULL_REFRESH);
  });

  it("a short hide keeps the stream", () => {
    last().emit("ready");
    visibility!(true);
    vi.advanceTimersByTime(1000);
    visibility!(false);
    vi.advanceTimersByTime(HIDDEN_CLOSE_MS);
    expect(last().closed).toBe(false);
    expect(FakeES.all).toHaveLength(1);
  });

  it("refreshes once when the device comes back online", () => {
    last().emit("ready");
    online!();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledWith(FULL_REFRESH);
  });

  it("stops everything when disposed", () => {
    const es = last();
    stop();
    expect(es.closed).toBe(true);
    es.emit("changes", { changes: [ch({})] });
    vi.advanceTimersByTime(POLL_MIN_MS * 10);
    expect(apply).not.toHaveBeenCalled();
    expect(visibility).toBeNull();
    expect(online).toBeNull();
    stop = () => {};
  });
});
