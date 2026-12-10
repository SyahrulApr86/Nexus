import { NoticeStore } from "@/lib/notices";

it("shows notices one at a time, oldest first, without repeating one already waiting", () => {
  const s = new NoticeStore();
  const seen: (string | null)[] = [];
  s.subscribe(() => seen.push(s.current()?.message ?? null));
  s.push("a");
  s.push("b");
  s.push("a");
  expect(s.current()?.message).toBe("a");
  s.dismiss(s.current()!.id);
  expect(s.current()?.message).toBe("b");
  s.dismiss(s.current()!.id);
  expect(s.current()).toBeNull();
  expect(seen).toEqual(["a", "a", "b", null]);
});

it("ignores a dismiss for a notice that is no longer on screen", () => {
  const s = new NoticeStore();
  s.push("a");
  const first = s.current()!.id;
  s.dismiss(first);
  s.push("b");
  s.dismiss(first);
  expect(s.current()?.message).toBe("b");
});
