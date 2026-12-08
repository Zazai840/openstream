import { useEffect, useState } from "react";
import SettingRow from "./components/SettingRow";
import type { Page } from "./nav";
import type { UpdateState } from "./openstreamBridge";

type Props = {
  state: UpdateState;
  copied: boolean;
  onUpdate(): void;
  onLater(): void;
  onCopy(): void;
  onShowLog(): void;
};

// "Installing dependencies and building the helpers (first run: a few minutes)"
// reads mid-sentence as "installing dependencies and building the helpers".
function stepName(label: string) {
  const plain = label.replace(/ \(.*\)$/, "");
  return plain.charAt(0).toLowerCase() + plain.slice(1);
}

export function UpdateCard({ state, copied, onUpdate, onLater, onCopy, onShowLog }: Props) {
  if (state.phase === "idle") return null;

  if (state.phase === "available") {
    const { version, total, changes } = state;
    const count = total ? `, ${total} ${total === 1 ? "change" : "changes"} since your build` : "";
    return (
      <section className="ask update" aria-label="Update available">
        <div className="card">
          <SettingRow
            stacked
            title="A new OpenStream is on main"
            desc={`Version ${version}${count}. It rebuilds from source in a few minutes; you can keep dictating.`}
          >
            <div>
              <div className="setting-item__control">
                <button type="button" className="btn btn--primary" onClick={onUpdate}>
                  Update and reopen
                </button>
                <button type="button" className="btn btn--ghost" onClick={onLater}>
                  Later
                </button>
              </div>
              {changes.length > 0 && (
                <ul className="update__changes">
                  {changes.map((subject, i) => (
                    <li key={i}>{subject}</li>
                  ))}
                  {total > changes.length && <li>and {total - changes.length} more</li>}
                </ul>
              )}
            </div>
          </SettingRow>
        </div>
      </section>
    );
  }

  if (state.phase === "updating") {
    const { step, steps, label } = state;
    const where = step ? `Step ${step} of ${steps}: ${stepName(label)}.` : "Getting the new version from main.";
    return (
      <section className="ask update" role="status" aria-label="Updating">
        <div className="card">
          <SettingRow
            stacked
            title="Updating OpenStream"
            desc={`${where} OpenStream quits and reopens by itself when it is done, after any dictation or call recording.`}
          >
            <div>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps} aria-valuenow={step}>
                <div className="progress__fill" style={{ width: `${(step / steps) * 100}%` }} />
              </div>
              {step > 0 && (
                <div className="setting-item__control">
                  <button type="button" className="btn btn--ghost" onClick={onShowLog}>
                    Show log
                  </button>
                </div>
              )}
            </div>
          </SettingRow>
        </div>
      </section>
    );
  }

  const stopped = state.step ? `It stopped at step ${state.step}: ${stepName(state.label ?? "")}.` : "It stopped before the build started.";
  return (
    <section className="ask update update--failed" role="alert" aria-label="Update failed">
      <div className="card">
        <SettingRow
          stacked
          title="The update didn’t finish"
          desc={`Your current version is still installed and working. ${state.reason ?? stopped}`}
        >
          <div className="setting-item__control">
            <button type="button" className="btn" onClick={onUpdate}>
              Try again
            </button>
            <button type="button" className="btn btn--ghost" onClick={onCopy}>
              {copied ? "Copied" : "Copy Terminal command"}
            </button>
            {state.hasLog && (
              <button type="button" className="btn btn--ghost" onClick={onShowLog}>
                Show log
              </button>
            )}
          </div>
        </SettingRow>
      </div>
    </section>
  );
}

export default function UpdateBanner({ page }: { page: Page }) {
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const { update } = window.openstream;
    const unsubscribe = update.onChange((next) => {
      setCopied(false);
      setState(next);
    });
    update.get().then(setState);
    return unsubscribe;
  }, []);

  if (page === "settings") return null;
  const { update } = window.openstream;
  return (
    <UpdateCard
      state={state}
      copied={copied}
      onUpdate={() => void update.start()}
      onLater={() => void update.later()}
      onCopy={() => void update.copyCommand().then(() => setCopied(true))}
      onShowLog={() => void update.showLog()}
    />
  );
}
