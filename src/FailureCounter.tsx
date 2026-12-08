import { useEffect, useState } from "react";
import SettingRow from "./components/SettingRow";
import Toggle from "./components/Toggle";
import type { Page } from "./nav";

// \u2011 is a non-breaking hyphen: the code word must not wrap in half.
const WHAT_IS_SENT =
  "When a press ends without text, OpenStream sends one code word, such as “no\u2011speech”, to a counter its developer reads. Never your words, audio, apps or any ID.";

// ADR-0006: asked once, on whichever page the window first shows. Settings
// has the switch itself, so the question stays out of the way there.
export function CounterQuestion({ page }: { page: Page }) {
  const [unanswered, setUnanswered] = useState(false);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setUnanswered(settings.countFailedPresses === null));
  }, [page]);

  if (!unanswered || page === "settings") return null;
  const answer = (yes: boolean) => {
    window.openstream.settings.setCountFailedPresses(yes).then(() => setUnanswered(false));
  };
  return (
    <section className="ask" aria-label="Count failed dictations?">
      <div className="card">
        <SettingRow stacked title="Count failed dictations?" desc={`${WHAT_IS_SENT} Change it any time in Settings.`}>
          <div className="setting-item__control">
            <button type="button" className="btn" onClick={() => answer(true)}>
              Yes, count them
            </button>
            <button type="button" className="btn" onClick={() => answer(false)}>
              No
            </button>
          </div>
        </SettingRow>
      </div>
    </section>
  );
}

export function CounterSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    window.openstream.settings.get().then((settings) => setEnabled(settings.countFailedPresses === true));
  }, []);

  return (
    <SettingRow title="Count failed dictations" desc={WHAT_IS_SENT}>
      <div className="setting-item__control">
        <Toggle
          label="Send a count when a dictation fails"
          checked={enabled ?? false}
          disabled={enabled === null}
          onChange={(next) => {
            setEnabled(next);
            window.openstream.settings
              .setCountFailedPresses(next)
              .then((settings) => setEnabled(settings.countFailedPresses === true));
          }}
        />
      </div>
    </SettingRow>
  );
}
