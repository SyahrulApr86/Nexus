import { whileAlive } from "@/editor/while-alive";

it("passes results through while the screen is mounted, and drops them after", async () => {
  const alive = { current: true };
  let finish!: (v: string) => void;
  const late = new Promise<string>((r) => (finish = r));
  const props = whileAlive({ now: async () => "a", later: () => late, sync: () => 3, label: "x" }, alive);
  expect(await props.now()).toBe("a");
  expect(props.sync()).toBe(3);
  expect(props.label).toBe("x");

  const pending = props.later();
  let settled = false;
  void pending.then(() => (settled = true), () => (settled = true));
  alive.current = false;
  finish("b");
  await new Promise((r) => setTimeout(r, 10));
  expect(settled).toBe(false);
});

it("drops errors after unmount too", async () => {
  const alive = { current: false };
  let settled = false;
  void whileAlive({ fail: async () => Promise.reject(new Error("x")) }, alive)
    .fail()
    .then(() => (settled = true), () => (settled = true));
  await new Promise((r) => setTimeout(r, 10));
  expect(settled).toBe(false);
});
