import type { UploadProgressState } from "../upload";
import { formatBytes } from "./ui";

export function UploadProgress(props: { progress: UploadProgressState; label: string; compact?: boolean }) {
  const { progress } = props;
  const phaseLabel =
    progress.phase === "preparing" ? "Preparing" : progress.phase === "finalizing" ? "Finishing" : "Uploading";
  const partLabel = progress.part && progress.totalParts ? ` part ${progress.part} of ${progress.totalParts}` : "";
  const bytesLabel = `${formatBytes(progress.loadedBytes)} of ${formatBytes(progress.totalBytes)}`;
  return (
    <div
      className={`upload-progress${props.compact ? " upload-progress-compact" : ""}`}
      role="status"
      aria-live="polite"
      aria-label={`${props.label} upload progress`}
    >
      <div className="upload-progress-header">
        <span className="upload-progress-label">{props.label}</span>
        <span className="upload-progress-value">{progress.percent}%</span>
      </div>
      <div
        className="upload-progress-track"
        role="progressbar"
        aria-label={`${props.label} upload progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
        aria-valuetext={`${progress.percent}% ${phaseLabel}${partLabel}, ${bytesLabel}`}
      >
        <div className="upload-progress-fill" style={{ width: `${progress.percent}%` }} />
      </div>
      <div className="upload-progress-detail small">
        {phaseLabel}
        {partLabel} · {bytesLabel}
      </div>
    </div>
  );
}
