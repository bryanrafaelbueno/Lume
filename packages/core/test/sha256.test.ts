import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Sha256, sha256Hex } from "../src/sha256";

const nodeSha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

describe("incremental SHA-256", () => {
  it("matches Node crypto for empty, ASCII, unicode and multi-block inputs", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("Olá, Lume! 🚀")).toBe(nodeSha(new TextEncoder().encode("Olá, Lume! 🚀")));
    const long = new Uint8Array(200_000);
    for (let index = 0; index < long.length; index += 1) long[index] = index % 251;
    expect(sha256Hex(long)).toBe(nodeSha(long));
  });

  it("hashes arbitrary chunk boundaries identically to a single pass", () => {
    const data = new Uint8Array(200_000);
    for (let index = 0; index < data.length; index += 1) data[index] = (index * 31) % 256;
    for (const chunkSize of [1, 7, 63, 64, 65, 1024, 4099]) {
      const hash = new Sha256();
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        hash.update(data.subarray(offset, Math.min(offset + chunkSize, data.length)));
      }
      expect(hash.digestHex(), `chunk size ${chunkSize}`).toBe(nodeSha(data));
    }
  });
});
