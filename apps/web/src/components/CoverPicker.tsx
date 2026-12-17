import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "./Icon";
import { errorMessage, Modal } from "./ui";

interface CoverPhoto {
  id: string;
  title: string;
  thumbUrl: string;
  url: string;
  tags?: string[];
  photographer?: string;
  photographerUrl?: string | null;
  sourceUrl?: string | null;
}

type CoverTab = "unsplash" | "upload" | "link";

const UNSPLASH_PHOTOS: Array<{ id: string; title: string; tags: string[] }> = [
  { id: "photo-1501785888041-af3ef285b470", title: "Mountain lake", tags: ["nature", "mountain", "lake", "landscape"] },
  { id: "photo-1469474968028-56623f02e42e", title: "Sunlit peaks", tags: ["nature", "mountain", "sun", "landscape"] },
  { id: "photo-1441974231531-c6227db76b6e", title: "Forest path", tags: ["nature", "forest", "trees", "green"] },
  { id: "photo-1470770841072-f978cf4d019e", title: "Alpine lake", tags: ["nature", "lake", "mountain", "calm"] },
  { id: "photo-1519681393784-d120267933ba", title: "Starry ridge", tags: ["night", "stars", "mountain", "dark"] },
  { id: "photo-1500534314209-a25ddb2bd429", title: "Dune light", tags: ["desert", "travel", "warm", "minimal"] },
  { id: "photo-1518837695005-2083093ee35b", title: "Ocean swells", tags: ["ocean", "waves", "water", "blue"] },
  { id: "photo-1505144808419-1957a94ca61e", title: "Aerial coast", tags: ["ocean", "beach", "aerial", "blue"] },
  { id: "photo-1470252649378-9c29740c9fa8", title: "Golden sky", tags: ["sunset", "sky", "warm", "clouds"] },
  { id: "photo-1495616811223-4d98c6e9c869", title: "Blue horizon", tags: ["sky", "blue", "calm", "minimal"] },
  { id: "photo-1557682250-33bd709cbe85", title: "Violet gradient", tags: ["abstract", "gradient", "purple", "color"] },
  { id: "photo-1558591710-4b4a1ae0f04d", title: "Soft waves", tags: ["abstract", "waves", "gradient", "color"] },
  { id: "photo-1518770660439-4636190af475", title: "Circuit board", tags: ["technology", "tech", "chip", "hardware"] },
  {
    id: "photo-1498050108023-c5249f4df085",
    title: "Workspace code",
    tags: ["work", "technology", "computer", "office"],
  },
  { id: "photo-1451187580459-43490279c0fa", title: "Planet network", tags: ["space", "technology", "earth", "dark"] },
  { id: "photo-1526374965328-7f61d4dc18c5", title: "Digital matrix", tags: ["technology", "code", "green", "data"] },
  { id: "photo-1497366754035-f200968a6e72", title: "Modern office", tags: ["work", "office", "interior", "minimal"] },
  { id: "photo-1486406146926-c627a92ad1ab", title: "City lines", tags: ["architecture", "building", "city", "urban"] },
  { id: "photo-1532094349884-543bc11b234d", title: "Laboratory", tags: ["science", "lab", "research", "blue"] },
  { id: "photo-1576086213369-97a306d36557", title: "Chemistry glass", tags: ["science", "chemistry", "lab", "glass"] },
  {
    id: "photo-1532187863486-abf9dbad1b69",
    title: "Science drop",
    tags: ["science", "laboratory", "research", "liquid"],
  },
  { id: "photo-1500530855697-b586d89ba3ee", title: "Quiet horizon", tags: ["nature", "minimal", "travel", "calm"] },
];

function unsplashImageUrl(id: string, width: number, height: number): string {
  return `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${width}&h=${height}&q=80`;
}

const COVER_PHOTOS: CoverPhoto[] = UNSPLASH_PHOTOS.map((photo) => ({
  id: photo.id,
  title: photo.title,
  tags: photo.tags,
  thumbUrl: unsplashImageUrl(photo.id, 480, 150),
  url: unsplashImageUrl(photo.id, 1800, 420),
  photographer: "Unsplash",
  photographerUrl: "https://unsplash.com",
  sourceUrl: "https://unsplash.com",
}));

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function validHttpsUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function cssBackground(url: string): string {
  return `url(${JSON.stringify(url)})`;
}

function preloadCoverImages(photos: CoverPhoto[], signal: AbortSignal): Promise<void> {
  const urls = Array.from(new Set(photos.map((photo) => photo.thumbUrl).filter(Boolean)));
  if (urls.length === 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let remaining = urls.length;
    let settled = false;
    let timeout = 0;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    timeout = window.setTimeout(finish, 6000);
    signal.addEventListener("abort", finish, { once: true });
    for (const url of urls) {
      let doneForImage = false;
      const done = () => {
        if (doneForImage) return;
        doneForImage = true;
        remaining -= 1;
        if (remaining <= 0) finish();
      };
      const image = new Image();
      image.onload = done;
      image.onerror = done;
      image.src = url;
      if (image.complete && image.naturalWidth > 0) done();
    }
  });
}

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
]);

export function CoverPicker(props: {
  workspaceId: string;
  initialCover: string | null;
  onApply: (cover: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<CoverTab>("unsplash");
  const [query, setQuery] = useState("");
  const [selectedPhotoUrl, setSelectedPhotoUrl] = useState<string | null>(props.initialCover);
  const [remotePhotos, setRemotePhotos] = useState<CoverPhoto[] | null>(null);
  const [liveSearch, setLiveSearch] = useState(false);
  const [searching, setSearching] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [linkValue, setLinkValue] = useState(
    props.initialCover && /^https:\/\//i.test(props.initialCover) ? props.initialCover : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!filePreview) return;
    return () => URL.revokeObjectURL(filePreview);
  }, [filePreview]);

  useEffect(() => {
    const term = query.trim();
    if (tab !== "unsplash" || term.length < 2) {
      setRemotePhotos(null);
      setLiveSearch(false);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setRemotePhotos(null);
    setLiveSearch(false);
    setSearching(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/covers/search?query=${encodeURIComponent(term)}`, {
        headers: { accept: "application/json" },
        credentials: "include",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return (await response.json()) as { results?: CoverPhoto[]; live?: boolean };
        })
        .then(async (data) => {
          const results = Array.isArray(data.results) ? data.results : [];
          if (results.length > 0) await preloadCoverImages(results, controller.signal);
          if (controller.signal.aborted) return;
          setRemotePhotos(results);
          setLiveSearch(Boolean(data.live));
        })
        .catch((caught) => {
          if ((caught as { name?: string }).name !== "AbortError") {
            setRemotePhotos(null);
            setLiveSearch(false);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, tab]);

  const localPhotos = useMemo(() => {
    const term = normalize(query);
    if (!term) return COVER_PHOTOS;
    return COVER_PHOTOS.filter((photo) => normalize(`${photo.title} ${(photo.tags ?? []).join(" ")}`).includes(term));
  }, [query]);

  const visiblePhotos = liveSearch ? (remotePhotos ?? []) : localPhotos;
  const normalizedLink = validHttpsUrl(linkValue);
  const previewUrl =
    tab === "unsplash" ? selectedPhotoUrl : tab === "upload" ? (filePreview ? filePreview : null) : normalizedLink;
  const canApply =
    !applying &&
    (tab === "unsplash" ? Boolean(previewUrl) : tab === "upload" ? Boolean(selectedFile) : Boolean(normalizedLink));

  function choosePhoto(photo: CoverPhoto) {
    setSelectedPhotoUrl(photo.url);
    setError(null);
  }

  function chooseFile(file: File) {
    setError(null);
    if (!ALLOWED_UPLOAD_TYPES.has(file.type.toLowerCase())) {
      setError("Choose a PNG, JPG, WebP, GIF, AVIF or SVG image.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Cover images must be 8 MB or smaller.");
      return;
    }
    setSelectedFile(file);
    setFilePreview(URL.createObjectURL(file));
  }

  async function applyCover() {
    if (!canApply) return;
    setApplying(true);
    setError(null);
    try {
      let nextCover: string;
      if (tab === "upload") {
        if (!selectedFile) return;
        const uploaded = await api.upload<{ file: { id: string } }>(
          `/api/workspaces/${encodeURIComponent(props.workspaceId)}/files`,
          selectedFile,
        );
        nextCover = `${window.location.origin}/api/covers/file/${uploaded.file.id}`;
      } else if (tab === "link") {
        const url = validHttpsUrl(linkValue);
        if (!url) {
          setError("Enter a valid https:// image link.");
          return;
        }
        nextCover = url;
      } else {
        if (!selectedPhotoUrl) return;
        nextCover = selectedPhotoUrl;
      }
      await props.onApply(nextCover);
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setApplying(false);
    }
  }

  async function removeCover() {
    setApplying(true);
    setError(null);
    try {
      await props.onApply(null);
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal
      title="Choose page cover"
      onClose={props.onClose}
      className="cover-picker-modal"
      footer={
        <div className="cover-picker-footer">
          {props.initialCover ? (
            <button type="button" className="btn btn-sm" onClick={() => void removeCover()} disabled={applying}>
              Remove cover
            </button>
          ) : (
            <span className="small">The cover spans the top of your page.</span>
          )}
          <div className="cover-picker-footer-actions">
            <button type="button" className="btn" onClick={props.onClose} disabled={applying}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!canApply} onClick={() => void applyCover()}>
              {applying ? (tab === "upload" ? "Uploading…" : "Saving…") : "Use cover"}
            </button>
          </div>
        </div>
      }
    >
      <div className="cover-picker">
        <div className="cover-picker-tabs" role="tablist" aria-label="Cover source">
          {(["unsplash", "upload", "link"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={`cover-picker-tab${tab === item ? " active" : ""}`}
              onClick={() => {
                setTab(item);
                setError(null);
              }}
            >
              <Icon name={item === "unsplash" ? "image" : item === "upload" ? "upload" : "link"} size={14} />
              {item === "unsplash" ? "Unsplash" : item === "upload" ? "Upload" : "Link"}
            </button>
          ))}
        </div>

        {error ? (
          <div className="cover-picker-error" role="alert">
            {error}
          </div>
        ) : null}

        {tab === "unsplash" ? (
          <div className="cover-picker-panel" role="tabpanel" aria-label="Unsplash photos">
            <div className="cover-picker-search">
              <span className="cover-picker-search-icon" aria-hidden="true">
                <Icon name="search" size={15} />
              </span>
              <input
                className="input cover-picker-input"
                aria-label="Search Unsplash photos"
                placeholder="Search photos by theme, color or mood…"
                data-autofocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {searching ? (
              <div className="cover-picker-searching" role="status" aria-live="polite">
                <span className="cover-picker-searching-label">
                  Searching
                  <span className="cover-picker-dots" aria-hidden="true">
                    <span>.</span>
                    <span>.</span>
                    <span>.</span>
                  </span>
                </span>
                <span className="small">Finding photos on Unsplash</span>
              </div>
            ) : null}
            {!searching ? (
              <p className="cover-picker-hint">
                {liveSearch
                  ? "Live results from Unsplash."
                  : "Photos from Unsplash. Pick one, upload your own image, or paste a link."}
              </p>
            ) : null}
            {searching ? null : visiblePhotos.length > 0 ? (
              <div className="cover-picker-grid" aria-label="Cover photos">
                {visiblePhotos.map((photo) => {
                  const selected = selectedPhotoUrl === photo.url;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      className={`cover-picker-photo${selected ? " selected" : ""}`}
                      aria-label={`Choose photo: ${photo.title}`}
                      aria-pressed={selected}
                      title={photo.photographer ? `${photo.title} by ${photo.photographer}` : photo.title}
                      onClick={() => choosePhoto(photo)}
                    >
                      <img src={photo.thumbUrl} alt="" loading="lazy" draggable={false} />
                      {selected ? (
                        <span className="cover-picker-photo-check" aria-hidden="true">
                          <Icon name="check" size={14} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="cover-picker-empty">
                <p>No photos match that search.</p>
                <p className="small">Try another keyword, upload your own image, or paste an image link.</p>
              </div>
            )}
          </div>
        ) : null}

        {tab === "upload" ? (
          <div className="cover-picker-panel" role="tabpanel" aria-label="Upload a cover image">
            <label className="cover-picker-upload">
              <span className="cover-picker-upload-icon" aria-hidden="true">
                <Icon name="upload" size={20} />
              </span>
              <span>
                <strong>Upload a cover image</strong>
                <span className="small">PNG, JPG, WebP, GIF, AVIF or SVG up to 8 MB</span>
              </span>
              <input
                type="file"
                className="sr-only"
                aria-label="Upload cover image"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml"
                disabled={applying}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  if (file) chooseFile(file);
                  input.value = "";
                }}
              />
            </label>
            {selectedFile ? (
              <p className="small cover-picker-file-meta">
                Selected: <strong>{selectedFile.name}</strong>
              </p>
            ) : (
              <p className="cover-picker-hint">Use a wide landscape image for the best banner result.</p>
            )}
            {filePreview ? (
              <div
                className="cover-picker-upload-preview"
                role="img"
                aria-label="Selected cover preview"
                style={{ backgroundImage: cssBackground(filePreview) }}
              />
            ) : null}
          </div>
        ) : null}

        {tab === "link" ? (
          <div className="cover-picker-panel" role="tabpanel" aria-label="Link to a cover image">
            <label className="cover-picker-field">
              <span className="cover-picker-label">Image link</span>
              <input
                className="input"
                aria-label="Cover image link"
                placeholder="https://images.unsplash.com/…"
                data-autofocus
                value={linkValue}
                onChange={(event) => {
                  setLinkValue(event.target.value);
                  setError(null);
                }}
              />
            </label>
            <p className="cover-picker-hint">
              Paste a public https:// image link. The image is cropped to fill the cover banner.
            </p>
            {linkValue.trim() && !normalizedLink ? (
              <p className="small cover-picker-invalid">Enter a valid https:// image link.</p>
            ) : null}
            {normalizedLink ? (
              <div
                className="cover-picker-upload-preview"
                role="img"
                aria-label="Cover link preview"
                style={{ backgroundImage: cssBackground(normalizedLink) }}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="cover-picker-footer-preview">
        <div
          className="cover-picker-preview"
          role="img"
          aria-label="Cover preview"
          style={previewUrl ? { backgroundImage: cssBackground(previewUrl) } : undefined}
        >
          {!previewUrl ? <span className="small">Cover preview</span> : null}
        </div>
        <span className="small">Wide banner, full page width</span>
      </div>
    </Modal>
  );
}
