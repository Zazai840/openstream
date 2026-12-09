import { useEffect, useMemo, useRef, useState } from "react";
import type { CallItem, CallView } from "../openstreamBridge";
import PageFrame from "../components/PageFrame";
import { PhoneIcon } from "../components/Icons";
import { groupByDay } from "../history/groupByDay";

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function minutes(call: CallView): string {
  return `${Math.max(1, Math.round((call.endedAt - call.startedAt) / 60000))} min`;
}

function statusLine(call: CallView): string {
  switch (call.status) {
    case "transcribing":
      return "Transcribing…";
    case "summarising":
      return call.downloadPercent !== null ? `Downloading the summary model… ${call.downloadPercent}%` : "Writing the summary…";
    case "failed":
      return call.failedAt === "summarising" ? "Summary failed" : "Transcript failed";
    default:
      return `${call.speakers.length} ${call.speakers.length === 1 ? "speaker" : "speakers"}`;
  }
}

export default function Calls() {
  const [calls, setCalls] = useState<CallView[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    window.openstream.calls.get().then(setCalls);
    return window.openstream.onCalls(setCalls);
  }, []);

  const groups = useMemo(
    () => groupByDay((calls ?? []).map((call) => ({ ...call, at: call.startedAt })), Date.now()),
    [calls],
  );
  const open = calls?.find((call) => call.id === openId) ?? null;

  if (open) {
    return (
      <CallDetail
        call={open}
        back={() => setOpenId(null)}
        onChange={setCalls}
        onRemoved={(next) => {
          setOpenId(null);
          setCalls(next);
        }}
      />
    );
  }

  return (
    <PageFrame
      title="Calls"
      lede="Calls you chose to transcribe: who said what, and a summary. They stay on this Mac, and the call audio is deleted once your transcript is saved."
    >
      {calls === null ? (
        <p className="hint">Loading…</p>
      ) : calls.length === 0 ? (
        <div className="card">
          <div className="empty">
            <PhoneIcon />
            <span>
              Nothing here yet. When a call app uses your microphone, OpenStream asks if you’d like it transcribed. You can
              turn this off under Settings → Detect calls.
            </span>
          </div>
        </div>
      ) : (
        groups.map((group) => (
          <section className="group" key={group.label}>
            <h2>{group.label}</h2>
            <div className="card">
              {group.entries.map((call) => (
                <button type="button" className="row row--disclosure" key={call.id} onClick={() => setOpenId(call.id)}>
                  <span className="row-label">
                    {call.appName || "Call"} · {minutes(call)}
                    <small>
                      {new Date(call.startedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} ·{" "}
                      <span className={call.status === "failed" ? "calls__failed" : undefined}>{statusLine(call)}</span>
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </PageFrame>
  );
}

function CallDetail({
  call,
  back,
  onChange,
  onRemoved,
}: {
  call: CallView;
  back: () => void;
  onChange: (calls: CallView[]) => void;
  onRemoved: (calls: CallView[]) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const turnRefs = useRef<(HTMLLIElement | null)[]>([]);
  const turns = call.turns ?? [];

  function say(text: string) {
    setNote(text);
    setTimeout(() => setNote(null), 2000);
  }

  // A summary item links to the last turn that began at or before its time.
  function jumpTo(seconds: number) {
    let index = 0;
    turns.forEach((turn, i) => {
      if (turn.start <= seconds) index = i;
    });
    setHighlight(index);
    turnRefs.current[index]?.scrollIntoView({ block: "center" });
  }

  function rename(speaker: string, name: string) {
    setEditing(null);
    window.openstream.calls.renameSpeaker(call.id, speaker, name).then(onChange);
  }

  const items = (list: CallItem[], render: (item: CallItem) => string) =>
    list.length === 0 ? (
      <p className="hint">None.</p>
    ) : (
      <ul className="calls__items">
        {list.map((item, i) => (
          <li key={i}>
            {render(item)}
            {item.at !== null && (
              <button type="button" className="linkbtn calls__time" onClick={() => jumpTo(item.at as number)}>
                {clock(item.at)}
              </button>
            )}
          </li>
        ))}
      </ul>
    );

  return (
    <PageFrame
      title={`${call.appName || "Call"} · ${minutes(call)}`}
      lede={`${new Date(call.startedAt).toLocaleString()} · ${statusLine(call)}`}
    >
      <div className="calls__bar">
        <button type="button" className="linkbtn" onClick={back}>
          ← All calls
        </button>
        {turns.length > 0 && (
          <>
            <button
              type="button"
              className="linkbtn"
              onClick={() => window.openstream.calls.copy(call.id).then((ok) => ok && say("Copied"))}
            >
              Copy
            </button>
            <button
              type="button"
              className="linkbtn"
              onClick={() => window.openstream.calls.export(call.id).then((r) => r.ok && say("Saved"))}
            >
              Export .md
            </button>
          </>
        )}
        {note && <span className="calls__note" role="status">{note}</span>}
        <span className="calls__spacer" />
        {confirmingRemove ? (
          <>
            <span>Delete this call?</span>
            <button
              type="button"
              className="linkbtn linkbtn--danger"
              onClick={() => window.openstream.calls.remove(call.id).then(onRemoved)}
            >
              Delete
            </button>
            <button type="button" className="linkbtn" onClick={() => setConfirmingRemove(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="linkbtn linkbtn--quiet" onClick={() => setConfirmingRemove(true)}>
            Delete
          </button>
        )}
      </div>

      {call.status === "failed" && (
        <div className="card">
          <div className="row">
            <span className="row-label">
              {call.failedAt === "summarising" ? "The summary could not be written." : "The call could not be transcribed."}
              <small>{call.error}</small>
            </span>
            <button type="button" className="linkbtn" onClick={() => window.openstream.calls.retry(call.id)}>
              Try again
            </button>
          </div>
        </div>
      )}

      {call.summary && (
        <section className="group">
          <h2>Summary</h2>
          <div className="card calls__card">
            <p className="hint">Written by a local model; the transcript below is the record.</p>
            <p>{call.summary.overview}</p>
            <h3>Decisions</h3>
            {items(call.summary.decisions, (item) => item.text)}
            <h3>Action items</h3>
            {items(call.summary.actionItems, (item) => `${item.owner ? `${item.owner}: ` : ""}${item.text}`)}
            <h3>Open questions</h3>
            {items(call.summary.openQuestions, (item) => item.text)}
          </div>
        </section>
      )}

      {turns.length > 0 && (
        <section className="group">
          <h2>Transcript</h2>
          <div className="card calls__card">
            <p className="calls__speakers">
              {call.speakers.map(({ speaker, name }) =>
                editing === speaker ? (
                  <form
                    key={speaker}
                    onSubmit={(event) => {
                      event.preventDefault();
                      rename(speaker, new FormData(event.currentTarget).get("name") as string);
                    }}
                  >
                    <input name="name" defaultValue={name} maxLength={60} autoFocus aria-label={`Name for ${speaker}`} onBlur={() => setEditing(null)} />
                  </form>
                ) : (
                  <button type="button" className="chip" key={speaker} onClick={() => setEditing(speaker)} title={`Rename ${speaker}`}>
                    {name} ✎
                  </button>
                ),
              )}
            </p>
            <ul className="calls__turns">
              {turns.map((turn, i) => (
                <li key={i} ref={(el) => { turnRefs.current[i] = el; }} className={highlight === i ? "calls__turn calls__turn--hit" : "calls__turn"}>
                  <span className="calls__stamp">{clock(turn.start)}</span>
                  <strong>{turn.name}</strong> {turn.text}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </PageFrame>
  );
}
