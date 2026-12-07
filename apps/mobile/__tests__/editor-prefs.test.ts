import { DEFAULT_EDITOR_PREFS, parseEditorPrefs } from "@/editor/prefs";

jest.mock("@/lib/prefs", () => ({ prefs: { get: () => null, set: () => undefined } }));

it("falls back to the defaults for missing, broken or mistyped values", () => {
  expect(parseEditorPrefs(null)).toEqual(DEFAULT_EDITOR_PREFS);
  expect(parseEditorPrefs("{")).toEqual(DEFAULT_EDITOR_PREFS);
  expect(parseEditorPrefs('{"livePreview":"no","focus":true}')).toEqual({ livePreview: true, focus: true, typewriter: false });
});
