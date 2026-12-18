import { Sha256, UPLOAD_LIMITS } from "@lume/core";
import { api, apiRequest } from "./api";

export interface UploadProgressState {
  phase: "preparing" | "uploading" | "finalizing";
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  part?: number;
  totalParts?: number;
}

export interface UploadedFile {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  downloadUrl?: string | null;
  status?: string;
}

interface UploadPlanResponse {
  fileId: string;
  mode: "direct" | "multipart";
  uploadUrl?: string;
  uploadSessionId?: string;
  partSize?: number;
  totalParts?: number;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

async function hashFileIncrementally(file: File, onProgress: (hashedBytes: number) => void): Promise<string> {
  const hash = new Sha256();
  const chunkSize = 2 * 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, file.size);
    const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
    hash.update(bytes);
    onProgress(end);
  }
  return hash.digestHex();
}

/**
 * Uploads a workspace file. Files up to the direct limit use the existing
 * single-request endpoint; larger files are hashed incrementally and uploaded
 * in multipart chunks with resumable-session semantics and live progress.
 */
export async function uploadWorkspaceFile(
  workspaceId: string,
  file: File,
  options: { onProgress?: (progress: UploadProgressState) => void } = {},
): Promise<{ file: UploadedFile }> {
  if (file.size === 0) throw new Error("Choose a file that is not empty.");
  const report = options.onProgress;
  const total = file.size;
  if (total <= UPLOAD_LIMITS.directMaxBytes) {
    report?.({ phase: "uploading", percent: 0, loadedBytes: 0, totalBytes: total });
    const result = await api.upload<{ file: UploadedFile }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/files`,
      file,
    );
    report?.({ phase: "uploading", percent: 100, loadedBytes: total, totalBytes: total });
    return { file: { ...result.file, name: result.file.name ?? file.name } };
  }

  report?.({ phase: "preparing", percent: 0, loadedBytes: 0, totalBytes: total });
  const sha256 = await hashFileIncrementally(file, (hashed) => {
    const ratio = total > 0 ? hashed / total : 1;
    report?.({
      phase: "preparing",
      percent: clampPercent(ratio * 10),
      loadedBytes: hashed,
      totalBytes: total,
    });
  });
  const plan = await api.post<UploadPlanResponse>(`/api/workspaces/${encodeURIComponent(workspaceId)}/uploads`, {
    name: file.name.slice(0, 200),
    mimeType: file.type || "application/octet-stream",
    sizeBytes: total,
    sha256,
  });
  if (plan.mode === "multipart" && plan.uploadSessionId && plan.partSize && plan.totalParts) {
    const { uploadSessionId, partSize, totalParts, fileId } = plan;
    for (let part = 1; part <= totalParts; part += 1) {
      const start = (part - 1) * partSize;
      const end = Math.min(start + partSize, total);
      report?.({
        phase: "uploading",
        percent: clampPercent(10 + ((part - 1) / totalParts) * 85),
        loadedBytes: start,
        totalBytes: total,
        part,
        totalParts,
      });
      const chunk = await file.slice(start, end).arrayBuffer();
      await apiRequest(`/api/uploads/${encodeURIComponent(uploadSessionId)}/parts/${part}`, {
        method: "PUT",
        binary: chunk,
        contentType: "application/octet-stream",
      });
      report?.({
        phase: "uploading",
        percent: clampPercent(10 + (part / totalParts) * 85),
        loadedBytes: end,
        totalBytes: total,
        part,
        totalParts,
      });
    }
    report?.({
      phase: "finalizing",
      percent: 96,
      loadedBytes: total,
      totalBytes: total,
      part: totalParts,
      totalParts,
    });
    const completed = await api.post<{ ok: boolean; file: { id: string; status: string } }>(
      `/api/uploads/${encodeURIComponent(uploadSessionId)}/complete`,
      {},
    );
    if (completed.file.status === "quarantined") {
      throw new Error(`"${file.name}" was quarantined by the file safety scan.`);
    }
    const metadata = await api.get<{ file: UploadedFile }>(`/api/files/${encodeURIComponent(completed.file.id)}`);
    report?.({
      phase: "finalizing",
      percent: 100,
      loadedBytes: total,
      totalBytes: total,
      part: totalParts,
      totalParts,
    });
    return { file: { ...metadata.file, name: metadata.file.name ?? file.name } };
  }

  if (plan.mode === "direct" && plan.uploadUrl) {
    const response = await fetch(plan.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: await file.arrayBuffer(),
    });
    if (!response.ok) {
      throw new Error(`Upload failed (HTTP ${response.status}).`);
    }
    const metadata = await api.get<{ file: UploadedFile }>(`/api/files/${encodeURIComponent(plan.fileId)}`);
    if (metadata.file.status === "quarantined") {
      throw new Error(`"${file.name}" was quarantined by the file safety scan.`);
    }
    report?.({ phase: "uploading", percent: 100, loadedBytes: total, totalBytes: total });
    return { file: { ...metadata.file, name: metadata.file.name ?? file.name } };
  }

  throw new Error("Unexpected upload plan returned by the server.");
}
