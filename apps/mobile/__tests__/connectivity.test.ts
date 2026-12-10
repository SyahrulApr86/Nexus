import { Connectivity, PROBE_MS, PROBE_TIMEOUT_MS } from "@/data/local/connectivity";

function fakeNetwork(initial: boolean) {
  let online = initial;
  const subs = new Set<(o: boolean) => void>();
  return {
    isOnline: () => online,
    subscribe: (fn: (o: boolean) => void) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    set(o: boolean) {
      online = o;
      subs.forEach((f) => f(o));
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("Connectivity", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("tells listeners when the network comes back and the server answers", async () => {
    const net = fakeNetwork(false);
    const c = new Connectivity(net, async () => ({}));
    const heard: boolean[] = [];
    c.subscribe((o) => heard.push(o));
    net.set(true);
    await flush();
    expect(c.isOnline()).toBe(true);
    expect(heard).toEqual([true]);
    net.set(false);
    expect(heard).toEqual([true, false]);
  });

  it("counts a probe that never answers as unreachable, then probes again", async () => {
    const net = fakeNetwork(false);
    let answer = false;
    const probe = jest.fn(() => (answer ? Promise.resolve({}) : new Promise(() => {})));
    const c = new Connectivity(net, probe);
    const heard: boolean[] = [];
    c.subscribe((o) => heard.push(o));
    net.set(true);
    await flush();
    // The network is up, but the first probe hangs: no news yet.
    expect(heard).toEqual([]);
    jest.advanceTimersByTime(PROBE_TIMEOUT_MS);
    await flush();
    expect(c.isOnline()).toBe(false);
    answer = true;
    jest.advanceTimersByTime(PROBE_MS);
    await flush();
    expect(c.isOnline()).toBe(true);
    expect(heard).toEqual([true]);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("treats any HTTP answer as reachable and runs one probe at a time", async () => {
    const net = fakeNetwork(true);
    const probe = jest.fn(() => Promise.reject(Object.assign(new Error("401"), { status: 401 })));
    const c = new Connectivity(net, probe);
    c.markUnreachable();
    expect(c.isOnline()).toBe(false);
    await Promise.all([c.check(), c.check()]);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(c.isOnline()).toBe(true);
    c.dispose();
  });
});
