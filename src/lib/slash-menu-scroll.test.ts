import { beforeEach, describe, expect, it } from "vitest";
import { isSlashMenuInternalScroll } from "./slash-menu-scroll";

describe("slash menu scroll event filtering", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("recognizes scrolls from the suggestion menu and its options", () => {
    const menu = document.createElement("div");
    menu.className = "bn-suggestion-menu";
    const option = document.createElement("div");
    menu.append(option);
    document.body.append(menu);

    expect(isSlashMenuInternalScroll(menu)).toBe(true);
    expect(isSlashMenuInternalScroll(option)).toBe(true);
  });

  it("does not suppress editor/document scroll targets", () => {
    const editor = document.createElement("div");
    editor.className = "bn-editor";
    document.body.append(editor);

    expect(isSlashMenuInternalScroll(editor)).toBe(false);
    expect(isSlashMenuInternalScroll(document)).toBe(false);
    expect(isSlashMenuInternalScroll(null)).toBe(false);
  });
});