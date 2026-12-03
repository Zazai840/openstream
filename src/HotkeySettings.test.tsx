// Source: the captain's Settings plan - the function-key guidance shows only
// while the shortcut is being changed (issue #435's capture mode), and it
// still explains availability without promising every key works.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShortcutRow } from "./HotkeySettings";

const OPTION = { keyCode: 58, modifiers: [] };

function draw(recording: boolean) {
  return renderToStaticMarkup(
    <ShortcutRow shortcut={OPTION} recording={recording} pending={false} error={null} onChange={() => {}} />,
  );
}

describe("ShortcutRow", () => {
  it("keeps the function-key guidance out of the way until the shortcut is being changed", () => {
    expect(draw(false)).not.toContain("F1–F12");
    expect(draw(false)).toContain("Change shortcut");
  });

  it("explains function-key availability without promising every key works while changing it", () => {
    const markup = draw(true);

    expect(markup).toContain("F1–F12 require the top row to be in function-key mode.");
    expect(markup).toContain("F13–F19 depend on keyboard support.");
    expect(markup).toContain("cannot reliably detect whether macOS or another app also uses a key.");
  });

  it("disables the button while listening so a second capture cannot start", () => {
    expect(draw(true)).toMatch(/<button[^>]*disabled=""[^>]*>Listening…/);
  });
});
