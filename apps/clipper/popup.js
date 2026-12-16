const $ = (id) => document.getElementById(id);
const fields = ["baseUrl", "token", "workspaceId", "mode"];

async function loadSettings() {
  const stored = await chrome.storage.local.get(fields);
  for (const field of fields) if (stored[field]) $(field).value = stored[field];
}
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}
async function extract(tab, mode) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (captureMode) => {
      const selection = String(window.getSelection() ?? "");
      const article = document.querySelector("article, main") || document.body;
      let html = article ? article.innerHTML : "";
      if (html.length > 450000) html = html.slice(0, 450000);
      return {
        title: document.title || location.href,
        url: location.href,
        content: captureMode === "selection" ? selection : article ? article.innerText.slice(0, 400000) : "",
        html: captureMode === "page" ? html : "",
        selection,
      };
    },
    args: [mode],
  });
  return result.result;
}
async function save() {
  const status = $("status");
  const baseUrl = $("baseUrl").value.replace(/\/$/, "");
  const token = $("token").value.trim();
  const workspaceId = $("workspaceId").value.trim();
  if (!token || !workspaceId) {
    status.textContent = "Informe token e workspace ID.";
    return;
  }
  await chrome.storage.local.set({ baseUrl, token, workspaceId, mode: $("mode").value });
  $("save").disabled = true;
  status.textContent = "Recortando…";
  try {
    const tab = await getActiveTab();
    const mode = $("mode").value;
    const captured = await extract(tab, mode);
    const title = $("title").value.trim() || captured.title;
    const body =
      mode === "selection"
        ? { url: captured.url, title, selection: captured.selection || captured.content }
        : mode === "url"
          ? { url: captured.url, title }
          : { url: captured.url, title, content: captured.content, html: captured.html };
    const response = await fetch(`${baseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/clipper/clip`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || `HTTP ${response.status}`);
    status.textContent = `Salvo! Página: ${baseUrl}/app/page/${data.pageId} (${data.blocks} blocos)`;
  } catch (error) {
    status.textContent = `Erro: ${error.message || error}`;
  } finally {
    $("save").disabled = false;
  }
}
document.addEventListener("DOMContentLoaded", async () => {
  await loadSettings();
  const tab = await getActiveTab();
  if (tab?.title) $("title").value = tab.title;
  $("save").addEventListener("click", save);
});
