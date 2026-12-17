import { check, group, sleep } from "k6";
import http from "k6/http";

const BASE = __ENV.LUME_BASE_URL || "http://127.0.0.1:8788";

export const options = {
  scenarios: {
    browse_reads: {
      executor: "constant-vus",
      vus: Number(__ENV.LUME_K6_READ_VUS || 25),
      duration: __ENV.LUME_K6_DURATION || "15s",
      exec: "browse",
    },
    page_writes: {
      executor: "constant-vus",
      vus: Number(__ENV.LUME_K6_WRITE_VUS || 5),
      duration: __ENV.LUME_K6_DURATION || "15s",
      exec: "write",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
    checks: ["rate>0.99"],
  },
};

function sessionHeaders(setupData) {
  return {
    Cookie: setupData.cookie,
    "x-csrf-token": setupData.csrf,
    "content-type": "application/json",
  };
}

export function setup() {
  const login = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({
      email: __ENV.LUME_K6_EMAIL || "seed@lume.local",
      password: __ENV.LUME_K6_PASSWORD || "",
    }),
    { headers: { "content-type": "application/json" } },
  );
  if (login.status !== 200) throw new Error(`Login falhou: ${login.status} ${login.body}`);
  const cookieHeader = login.headers["Set-Cookie"] || login.headers["set-cookie"] || "";
  const cookie = String(cookieHeader).split(";")[0];
  const csrf = JSON.parse(login.body).csrfToken;
  const headers = { Cookie: cookie, "content-type": "application/json" };
  const workspaces = JSON.parse(http.get(`${BASE}/api/workspaces`, { headers }).body).workspaces;
  const workspace = workspaces[0];
  const pages = JSON.parse(http.get(`${BASE}/api/workspaces/${workspace.id}/pages`, { headers }).body).pages;
  const page = pages.find((item) => !item.inTrash) || pages[0];
  if (!page) throw new Error("Nenhuma página no workspace de seed");
  const search = JSON.parse(
    http.get(`${BASE}/api/workspaces/${workspace.id}/search?q=bem-vindo&limit=5`, { headers }).body,
  );
  return { cookie, csrf, workspaceId: workspace.id, pageId: page.id, initialSearchTotal: search.total ?? 0 };
}

export function browse(data) {
  const headers = { Cookie: data.cookie };
  let response;
  group("page read", () => {
    response = http.get(`${BASE}/api/pages/${data.pageId}`, { headers, tags: { type: "read_page" } });
    check(response, { "GET page 200": (r) => r.status === 200 });
  });
  group("search", () => {
    response = http.get(`${BASE}/api/workspaces/${data.workspaceId}/search?q=bem-vindo&limit=10`, {
      headers,
      tags: { type: "search" },
    });
    check(response, { "search 200": (r) => r.status === 200 });
  });
  group("list pages", () => {
    response = http.get(`${BASE}/api/workspaces/${data.workspaceId}/pages`, {
      headers,
      tags: { type: "list_pages" },
    });
    check(response, { "GET pages 200": (r) => r.status === 200 });
  });
  sleep(0.2);
}

export function write(data) {
  const response = http.post(
    `${BASE}/api/pages/${data.pageId}/comments`,
    JSON.stringify({ content: `Comentário k6 ${__VU}-${__ITER}` }),
    { headers: sessionHeaders(data), tags: { type: "write_comment" } },
  );
  check(response, { "POST comment 201": (r) => r.status === 201 });
  sleep(0.3);
}
