import { hotkeyAction, type KeyLike } from "@/editor/hotkeys";

const press = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

describe("hotkeyAction", () => {
  it("maps the web's Mod shortcuts with Ctrl or Cmd", () => {
    expect(hotkeyAction(press("o", { ctrlKey: true }))).toBe("switcher");
    expect(hotkeyAction(press("o", { metaKey: true }))).toBe("switcher");
    expect(hotkeyAction(press("P", { metaKey: true }))).toBe("commands");
    expect(hotkeyAction(press("e", { ctrlKey: true }))).toBe("toggle-reader");
    expect(hotkeyAction(press("g", { ctrlKey: true }))).toBe("graph");
    expect(hotkeyAction(press("s", { ctrlKey: true }))).toBe("save");
    expect(hotkeyAction(press(",", { metaKey: true }))).toBe("settings");
    expect(hotkeyAction(press("n", { metaKey: true }))).toBe("new-note");
  });

  it("maps the Shift combinations", () => {
    expect(hotkeyAction(press("F", { ctrlKey: true, shiftKey: true }))).toBe("search");
    expect(hotkeyAction(press("D", { metaKey: true, shiftKey: true }))).toBe("today");
    expect(hotkeyAction(press("Enter", { ctrlKey: true, shiftKey: true }))).toBe("focus");
    expect(hotkeyAction(press("o", { ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it("uses the physical key for Alt shortcuts", () => {
    expect(hotkeyAction(press("n", { altKey: true }))).toBe("new-note");
    expect(hotkeyAction(press("˜", { altKey: true, code: "KeyN" }))).toBe("new-note");
    expect(hotkeyAction(press("∑", { altKey: true, code: "KeyW" }))).toBe("back");
    expect(hotkeyAction(press("ArrowLeft", { altKey: true, metaKey: true }))).toBe("back");
  });

  it("leaves editor keys and plain typing alone", () => {
    expect(hotkeyAction(press("b", { ctrlKey: true }))).toBeNull(); // bold
    expect(hotkeyAction(press("d", { ctrlKey: true }))).toBeNull(); // select next match
    expect(hotkeyAction(press("z", { metaKey: true }))).toBeNull();
    expect(hotkeyAction(press("o"))).toBeNull();
    expect(hotkeyAction(press("g", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(hotkeyAction(press("o", { ctrlKey: true, isComposing: true }))).toBeNull();
  });
});
