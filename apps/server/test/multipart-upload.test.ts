import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Multipart User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  return {
    cookie: String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!,
    csrf: (response.json() as { csrfToken: string }).csrfToken,
  };
}

const headers = (session: { cookie: string; csrf: string }) => ({
  cookie: session.cookie,
  "x-csrf-token": session.csrf,
});

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "multipart-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("Multipart uploads - planning, parts, completion and checksum", () => {
  it("uploads a file above 20 MiB in 5 MiB parts, completes it and serves the exact signed download", async () => {
    const session = await register(`multipart-${Date.now()}@example.com`);
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(session),
      payload: { name: "Multipart WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    const size = 20 * 1024 * 1024 + 1;
    const data = Buffer.alloc(size, 0x5a);
    data[size - 1] = 0x01;
    const sha256 = createHash("sha256").update(data).digest("hex");
    const planResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(session),
      payload: {
        name: "large-sample.bin",
        mimeType: "application/octet-stream",
        sizeBytes: size,
        sha256,
      },
    });
    expect(planResponse.statusCode, planResponse.body).toBe(201);
    const plan = planResponse.json() as {
      fileId: string;
      mode: string;
      uploadSessionId: string;
      partSize: number;
      totalParts: number;
    };
    expect(plan.mode).toBe("multipart");
    expect(plan.partSize).toBe(5 * 1024 * 1024);
    expect(plan.totalParts).toBe(5);

    for (let part = 1; part <= plan.totalParts; part += 1) {
      const start = (part - 1) * plan.partSize;
      const end = Math.min(start + plan.partSize, size);
      const partResponse = await built.app.inject({
        method: "PUT",
        url: `/api/uploads/${plan.uploadSessionId}/parts/${part}`,
        headers: { ...headers(session), "content-type": "application/octet-stream" },
        payload: data.subarray(start, end),
      });
      expect(partResponse.statusCode, partResponse.body).toBe(204);
    }

    const completed = await built.app.inject({
      method: "POST",
      url: `/api/uploads/${plan.uploadSessionId}/complete`,
      headers: headers(session),
      payload: {},
    });
    expect(completed.statusCode, completed.body).toBe(200);
    expect((completed.json() as { file: { id: string; status: string } }).file).toMatchObject({
      id: plan.fileId,
      status: "uploaded",
    });
    const meta = await built.app.inject({
      method: "GET",
      url: `/api/files/${plan.fileId}`,
      headers: { cookie: session.cookie },
    });
    expect(meta.statusCode, meta.body).toBe(200);
    const file = (meta.json() as { file: { name: string; sizeBytes: number; sha256: string; downloadUrl: string } })
      .file;
    expect(file).toMatchObject({ name: "large-sample.bin", sizeBytes: size, sha256 });
    const downloadPath = new URL(file.downloadUrl).pathname + new URL(file.downloadUrl).search;
    const download = await built.app.inject({ method: "GET", url: downloadPath });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(data)).toBe(true);
  });

  it("rejects completion when parts are missing and rejects invalid planning payloads", async () => {
    const session = await register(`multipart-missing-${Date.now()}@example.com`);
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(session),
      payload: { name: "Multipart Missing WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    const planResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(session),
      payload: {
        name: "missing-parts.bin",
        mimeType: "application/octet-stream",
        sizeBytes: 20 * 1024 * 1024 + 5,
        sha256: "b".repeat(64),
      },
    });
    expect(planResponse.statusCode, planResponse.body).toBe(201);
    const plan = planResponse.json() as { uploadSessionId: string };
    const incomplete = await built.app.inject({
      method: "POST",
      url: `/api/uploads/${plan.uploadSessionId}/complete`,
      headers: headers(session),
      payload: {},
    });
    expect(incomplete.statusCode, incomplete.body).toBe(400);
    expect(incomplete.body).toContain("Missing part");

    const invalid = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(session),
      payload: { name: "bad.bin", sizeBytes: 20 * 1024 * 1024 + 1, sha256: "not-a-hash" },
    });
    expect(invalid.statusCode, invalid.body).toBe(400);
  });
});
