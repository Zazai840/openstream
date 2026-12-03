import { useEffect, useState } from "react";
import type { ModelCatalog, ModelOption } from "./openstreamBridge";

function sizeLabel(mb: number): string {
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb} MB`;
}

function measuredLabel(model: ModelOption): string {
  if (!model.measured) return "Accuracy not measured";
  return `${model.measured.cleanWer}% of words wrong on clean audio, ${model.measured.noisyWer}% with noise, ${model.measured.msPerClip} ms a clip`;
}

// OPEN-6: every model the app can run, described, with the one that suits
// this Mac and the chosen dictation language marked. The others stay visible
// and selectable; only a model the Mac's macOS cannot load is disabled.
export default function ModelSettings({ language }: { language: string }) {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    window.openstream.models
      .catalog()
      .then((next) => current && setCatalog(next))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [language]);

  if (failed) return <p className="setting-error">Could not read the list of models.</p>;
  if (!catalog) return <p className="setting-item__desc">Checking which models suit this Mac…</p>;

  const choose = (id: string) => {
    setCatalog({ ...catalog, selectedId: id });
    window.openstream.settings
      .setTranscriptionModel(id)
      .then((settings) => setCatalog((now) => (now ? { ...now, selectedId: settings.transcriptionModel } : now)))
      .catch(() => setFailed(true));
  };

  return (
    <fieldset className="model-list" aria-label="Transcription model">
      {catalog.models.map((model) => {
        const recommended = model.id === catalog.recommendedId;
        return (
          <label key={model.id} className="model-option">
            <input
              type="radio"
              name="transcription-model"
              value={model.id}
              checked={catalog.selectedId === model.id}
              disabled={!model.selectable}
              onChange={() => choose(model.id)}
            />
            <span className="model-option__body">
              <span className="setting-item__name">
                {model.name}
                {recommended && <span className="pill pill--ok">Recommended for this Mac</span>}
                {model.installed && <span className="pill pill--muted">Downloaded</span>}
              </span>
              <span className="setting-item__desc">{model.summary}</span>
              <span className="setting-item__desc">{model.detail}</span>
              <span className="setting-item__desc">
                {model.languageLabel}. {model.installed ? "Already downloaded" : `${sizeLabel(model.downloadMB)} download`}.{" "}
                {measuredLabel(model)}.
              </span>
              {!model.supportsLanguage && (
                <span className="setting-error">Does not support your dictation language.</span>
              )}
              {model.problems.map((problem) => (
                <span key={problem} className="setting-error">
                  {problem}.
                </span>
              ))}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
