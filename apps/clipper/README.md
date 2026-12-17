# Lume Web Clipper

Manifest V3 browser extension (Chrome/Edge/Brave) that saves the current page, selection or bookmark to a Lume workspace via `POST /api/workspaces/:wid/clipper/clip`.

## Local installation

1. Create a PAT in **Developers -> Tokens** with `insert_content` and a linked workspace.
2. Open `chrome://extensions`, enable Developer mode and click **Load unpacked**, selecting `apps/clipper`.
3. In the popup, enter the Lume URL (default `http://localhost:8787`), token and workspace ID.

## Security

The token is stored only in `chrome.storage.local`; the extension sends data only to the configured Lume instance and does not run remote scripts.
