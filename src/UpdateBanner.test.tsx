// Source: the approved update-prompt preview - one primary action when an update
// is available, the step while it builds, and a failure that says the current
// version still works with Try again, Copy Terminal command and Show log.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UpdateCard } from "./UpdateBanner";
import type { UpdateState } from "./openstreamBridge";

const noop = () => {};
const draw = (state: UpdateState) =>
  renderToStaticMarkup(
    <UpdateCard state={state} copied={false} onUpdate={noop} onLater={noop} onCopy={noop} onShowLog={noop} />,
  );

describe("UpdateCard", () => {
  it("shows nothing without an update", () => {
    expect(draw({ phase: "idle" })).toBe("");
  });

  it("offers the version with its commits, and counts those it does not list", () => {
    const markup = draw({ phase: "available", version: "0.0.2", total: 7, changes: ["fix: a", "fix: b", "fix: c", "fix: d", "fix: e"] });
    expect(markup).toContain("Version 0.0.2, 7 changes since your build.");
    expect(markup).toContain("Update and reopen");
    expect(markup).toContain("Later");
    expect(markup).toContain("fix: e");
    expect(markup).toContain("and 2 more");
  });

  it("names the step reached while updating", () => {
    const markup = draw({ phase: "updating", version: "0.0.2", step: 2, steps: 4, label: "Packaging the app" });
    expect(markup).toContain("Step 2 of 4: packaging the app.");
    expect(markup).toContain('role="status"');
  });

  it("says the current version still works and where a failed build stopped", () => {
    const markup = draw({
      phase: "failed", version: "0.0.2", step: 1, reason: null, hasLog: true,
      label: "Installing dependencies and building the helpers (first run: a few minutes)",
    });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Your current version is still installed and working.");
    expect(markup).toContain("It stopped at step 1: installing dependencies and building the helpers.");
    for (const button of ["Try again", "Copy Terminal command", "Show log"]) expect(markup).toContain(button);
  });

  it("gives the reason, and no log, when the source folder was refused", () => {
    const markup = draw({ phase: "failed", version: "0.0.2", step: 0, reason: "The source folder has local changes.", hasLog: false });
    expect(markup).toContain("The source folder has local changes.");
    expect(markup).not.toContain("Show log");
  });
});
