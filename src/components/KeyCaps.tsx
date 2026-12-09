import { hotkeyParts } from "../hotkey/keycodeMap";
import type { StoredHotkey } from "../hotkey/captureHotkey";

// Renders a stored shortcut as separate keycaps: ⌃ ⌥ D or Option.
export default function KeyCaps({ hotkey, large = false, pressed = false }: { hotkey: StoredHotkey; large?: boolean; pressed?: boolean }) {
  return (
    <span className={large ? `keys keys--lg${pressed ? " keys--down" : ""}` : "keys"}>
      {hotkeyParts(hotkey).map((part, index) => (
        <kbd className="keycap" key={`${part}-${index}`}>
          {part}
        </kbd>
      ))}
    </span>
  );
}
