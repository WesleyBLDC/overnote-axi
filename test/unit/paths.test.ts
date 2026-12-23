import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isTrustedRuntimeDir, isTrustedSocket, resolvePaths } from "../../src/config/paths.js";
import { assertIsolated } from "../fixtures/guard.js";

describe("resolvePaths", () => {
  it("honors OVERNOTE_SUPPORT_DIR and OVERNOTE_RUNTIME_DIR", () => {
    const paths = resolvePaths({
      env: { OVERNOTE_SUPPORT_DIR: "/tmp/x/support", OVERNOTE_RUNTIME_DIR: "/tmp/x/run" },
      home: "/Users/someone",
      uid: 501,
    });
    expect(paths).toEqual({
      supportDir: "/tmp/x/support",
      database: "/tmp/x/support/notes.sqlite",
      runtimeDir: "/tmp/x/run",
      socket: "/tmp/x/run/helper.sock",
    });
  });
});

describe("trust checks", () => {
  const uid = os.userInfo().uid;
  let root: string;

  beforeEach(() => {
    root = mkdtempSync("/tmp/onx-trust-");
    assertIsolated(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("trusts only a private directory owned by the user", () => {
    const dir = path.join(root, "run");
    mkdirSync(dir, { mode: 0o700 });
    expect(isTrustedRuntimeDir(dir, uid)).toBe(true);
    expect(isTrustedRuntimeDir(dir, uid + 1)).toBe(false);
    chmodSync(dir, 0o750);
    expect(isTrustedRuntimeDir(dir, uid)).toBe(false);
    chmodSync(dir, 0o702);
    expect(isTrustedRuntimeDir(dir, uid)).toBe(false);
  });

  it("trusts only a real socket owned by the user", async () => {
    const socket = path.join(root, "helper.sock");
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    try {
      expect(isTrustedSocket(socket, uid)).toBe(true);
      expect(isTrustedSocket(socket, uid + 1)).toBe(false);
      const link = path.join(root, "link.sock");
      symlinkSync(socket, link);
      expect(isTrustedSocket(link, uid)).toBe(false);
      const file = path.join(root, "plain.sock");
      writeFileSync(file, "");
      expect(isTrustedSocket(file, uid)).toBe(false);
      expect(isTrustedSocket(path.join(root, "missing.sock"), uid)).toBe(false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
