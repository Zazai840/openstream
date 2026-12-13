import { NODE_LABEL, PIPELINE, type NodeState, type PipelineNode } from "../homeHealth";

const GLYPH: Record<NodeState, string> = { ok: "✓", bad: "!", waiting: "…", asleep: "·" };
const WORD: Record<NodeState, string> = { ok: "working", bad: "stopped", waiting: "starting", asleep: "asleep" };

// The four checks a dictation passes through, joined by one thin line. Every
// state has a glyph and a word for assistive tech, so colour is never the only
// signal. `lit` marks the check a live dictation is passing through now;
// checks after a stopped one are dimmed.
export default function Pipeline({
  states,
  lit = [],
}: {
  states: Record<PipelineNode, NodeState>;
  lit?: readonly PipelineNode[];
}) {
  const firstBad = PIPELINE.findIndex((node) => states[node] === "bad");
  return (
    <ol className="pipe" aria-label="Checks">
      {PIPELINE.map((node, index) => {
        // Past a stopped check the others are not known to work, so they say so.
        const unchecked = firstBad >= 0 && index > firstBad && states[node] === "ok";
        return (
        <li
          key={node}
          className="pipe__node"
          data-state={states[node]}
          data-lit={lit.includes(node) || undefined}
          data-after={(firstBad >= 0 && index > firstBad) || undefined}
        >
          <span className="pipe__dot" aria-hidden="true">
            {unchecked ? "·" : GLYPH[states[node]]}
          </span>
          {NODE_LABEL[node]}
          <span className="visually-hidden"> {unchecked ? "not checked" : WORD[states[node]]}</span>
        </li>
        );
      })}
    </ol>
  );
}
