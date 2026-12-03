import { hotkeyParts } from "../hotkey/keycodeMap";
import type { StoredHotkey } from "../hotkey/captureHotkey";

// Renders a stored shortcut as separate keycaps: ⌃ ⌥ D or Option.
export default function KeyCaps({ hotkey, large = false }: { hotkey: StoredHotkey; large?: boolean }) {
  return (
    <span className={large ? "keys keys--lg" : "keys"}>
      {hotkeyParts(hotkey).map((part, index) => (
        <kbd className="keycap" key={`${part}-${index}`}>
          {part}
        </kbd>
      ))}
    </span>
  );
}
