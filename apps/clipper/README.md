# Lume Web Clipper

Extensão Manifest V3 (Chrome/Edge/Brave) que salva a página atual, a seleção ou um bookmark no workspace Lume via `POST /api/workspaces/:wid/clipper/clip`.

## Instalação local

1. Gere um PAT em **Desenvolvedores → Tokens** com `insert_content` e workspace vinculado.
2. Abra `chrome://extensions`, ative o Modo do desenvolvedor e clique em **Carregar sem compactação** apontando para `apps/clipper`.
3. No popup, informe URL do Lume (padrão `http://localhost:8787`), token e workspace ID.

## Segurança

O token fica apenas em `chrome.storage.local`; a extensão só envia dados ao Lume configurado e não executa scripts remotos.
