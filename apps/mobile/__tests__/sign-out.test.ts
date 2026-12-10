import { unsyncedMessage } from "@/data/sign-out";

it("names how many unsynced edits signing out deletes", () => {
  expect(unsyncedMessage(1)).toMatch(/^1 edit hasn’t reached the server yet\..*that edit included/);
  expect(unsyncedMessage(3)).toMatch(/^3 edits haven’t reached the server yet\..*those edits included/);
});
