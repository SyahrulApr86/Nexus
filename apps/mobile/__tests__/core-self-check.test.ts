import { runCoreSelfCheck } from "@/lib/core-self-check";

// The same checks run on Hermes in the dev build (/dev-checks) and compile with hermesc on CI;
// here they prove the expected values themselves are right.
it("passes every @nexus/core regex check on the test runtime", () => {
  const failed = runCoreSelfCheck().filter((r) => !r.ok);
  expect(failed).toEqual([]);
});
