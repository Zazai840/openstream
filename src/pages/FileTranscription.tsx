import { useEffect, useState } from "react";
import type { FileTranscriptionJob } from "../openstreamBridge";
import StatusPill, { type PillTone } from "../components/StatusPill";
import PageFrame from "../components/PageFrame";
import { FileIcon } from "../components/Icons";

function statusPill(status: FileTranscriptionJob["status"]): { tone: PillTone; label: string } {
  switch (status) {
    case "queued":
      return { tone: "muted", label: "Queued" };
    case "transcribing":
      return { tone: "wait", label: "Transcribing…" };
    case "done":
      return { tone: "ok", label: "Done" };
    case "failed":
      return { tone: "err", label: "Failed" };
  }
}

function elapsedLabel(job: FileTranscriptionJob, now: number): string | null {
  if (!job.startedAt) return null;
  const end = job.finishedAt ?? now;
  const seconds = Math.max(0, Math.round((end - job.startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function FileTranscription() {
  const [jobs, setJobs] = useState<FileTranscriptionJob[]>([]);
  const [dragging, setDragging] = useState(false);
  // "Copied" and "Saved to …" live in the file's own row.
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    window.openstream.fileTranscription.getQueue().then(setJobs);
    return window.openstream.onFileTranscriptionQueue(setJobs);
  }, []);

  // The elapsed-time readout on an in-flight job needs its own clock - the
  // job list itself only changes on a status transition, not every second.
  useEffect(() => {
    if (!jobs.some((job) => job.status === "transcribing")) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [jobs]);

  function handleDrop(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    const paths = Array.from(event.dataTransfer.files)
      .map((file) => window.openstream.files.getPathForFile(file))
      .filter((filePath) => filePath.length > 0);
    if (paths.length > 0) void window.openstream.fileTranscription.add(paths);
  }

  async function copyJob(id: string) {
    const result = await window.openstream.fileTranscription.copy(id);
    setFeedback((current) => ({ ...current, [id]: result.ok ? "Copied to the clipboard." : result.reason }));
  }

  async function saveJob(id: string) {
    const result = await window.openstream.fileTranscription.save(id);
    setFeedback((current) => ({ ...current, [id]: result.ok ? `Saved to ${result.path}` : result.reason }));
  }

  const hasFinished = jobs.some((job) => job.status === "done" || job.status === "failed");
  const engineBusy = jobs.some((job) => job.status === "transcribing");

  const chooseButton = (
    <button
      type="button"
      className="btn btn--primary"
      onClick={() => void window.openstream.fileTranscription.chooseFiles()}
    >
      Choose files…
    </button>
  );

  return (
    // The whole page takes drops, so a file lands wherever it is let go.
    <div
      className="content"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <PageFrame title="Files" lede="Turn a meeting recording, voice memo or lecture into text. Drop in one file or several.">
        {jobs.length === 0 ? (
          <div className={`drop-zone${dragging ? " drop-zone--active" : ""}`}>
            <FileIcon className="drop-zone__icon" />
            <p className="drop-zone__title">Drop audio files here</p>
            <p className="drop-zone__desc">or</p>
            {chooseButton}
          </div>
        ) : (
          <div className={`drop-bar${dragging ? " drop-bar--active" : ""}`}>
            <FileIcon className="drop-bar__icon" />
            <span className="drop-bar__text">Drop more audio files anywhere on this page, or</span>
            {chooseButton}
          </div>
        )}

        {jobs.length > 0 && (
          <div className="card">
            {jobs.map((job) => {
              const pill = statusPill(job.status);
              const time = elapsedLabel(job, now);
              const opening = job.status === "done" && job.text ? job.text.trim() : "";
              return (
                <div className="row queue-row" key={job.id}>
                  <span className="row-label queue-row__name">
                    {job.name}
                    {time && <small>{time}</small>}
                    {opening && <span className="queue-row__opening">{opening}</span>}
                    {job.status === "failed" && job.error && <span className="queue-row__error">{job.error}</span>}
                    {feedback[job.id] && <small className="queue-row__feedback">{feedback[job.id]}</small>}
                  </span>
                  <StatusPill tone={pill.tone} label={pill.label} />
                  <div className="queue-row__actions">
                    {job.status === "done" && (
                      <>
                        <button type="button" className="linkbtn" onClick={() => void copyJob(job.id)}>
                          Copy
                        </button>
                        <button type="button" className="linkbtn" onClick={() => void saveJob(job.id)}>
                          Save
                        </button>
                      </>
                    )}
                    {job.status === "failed" && (
                      <button
                        type="button"
                        className="linkbtn"
                        onClick={() => void window.openstream.fileTranscription.retry(job.id)}
                      >
                        Retry
                      </button>
                    )}
                    {job.status !== "transcribing" && (
                      <button
                        type="button"
                        className="linkbtn linkbtn--quiet"
                        onClick={() => void window.openstream.fileTranscription.remove(job.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasFinished && (
          <div>
            <button
              type="button"
              className="linkbtn linkbtn--quiet"
              onClick={() => void window.openstream.fileTranscription.clearFinished()}
            >
              Clear finished
            </button>
          </div>
        )}

        {engineBusy && (
          <p className="hint">
            Dictation shares this engine: if you hold push-to-talk while a file transcribes, you{"’"}ll see {"“"}A file{"’"}s
            still transcribing{"”"} instead of your words landing. Try again once it finishes.
          </p>
        )}
      </PageFrame>
    </div>
  );
}
