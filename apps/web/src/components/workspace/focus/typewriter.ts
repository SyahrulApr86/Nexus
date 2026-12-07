// The extension lives in @nexus/editor (shared with the mobile editor); here it follows the focus preferences.
import { typewriter as base } from "@nexus/editor/focus/typewriter";
import { readFocusPrefs, subscribeFocusPrefs } from "./focus-prefs";

export { centersCaret } from "@nexus/editor/focus/typewriter";
export const typewriter = () => base({ read: () => readFocusPrefs().typewriter, subscribe: subscribeFocusPrefs });
