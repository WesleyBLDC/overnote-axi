/**
 * The RPC client, the writer's error translation, and the probe against a scripted socket server
 * in a temp runtime dir (no real helper).
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AxiError } from "../../src/errors.js";
import { connectWriter } from "../../src/helper/notes-writer.js";
import { assertIsolated } from "../fixtures/guard.js";

type Handler = (request: { id: number; method: string; params: unknown }, reply: (line: unknown) => void) => void;

const uid = os.userInfo().uid;

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("helper socket client", () => {
  let root: string;
  let runtimeDir: string;
  let socket: string;
  let server: net.Server | null;
  let received: { method: string; params: unknown }[];
  let connections: Set<net.Socket>;

  async function serve(handler: Handler): Promise<void> {
    server = net.createServer((connection) => {
      connections.add(connection);
      connection.on("close", () => connections.delete(connection));
      let buffer = "";
      connection.setEncoding("utf8");
      connection.on("data", (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const request = JSON.parse(buffer.slice(0, newline)) as { id: number; method: string; params: unknown };
          buffer = buffer.slice(newline + 1);
          received.push({ method: request.method, params: request.params });
          handler(request, (line) => connection.write(`${typeof line === "string" ? line : JSON.stringify(line)}\n`));
          newline = buffer.indexOf("\n");
        }
      });
      connection.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => server!.listen(socket, resolve));
  }

  beforeEach(() => {
    root = mkdtempSync("/tmp/onx-rpc-");
    runtimeDir = path.join(root, "run");
    socket = path.join(runtimeDir, "helper.sock");
    assertIsolated(socket);
    mkdirSync(runtimeDir, { mode: 0o700 });
    server = null;
    received = [];
    connections = new Set();
  });

  afterEach(async () => {
    if (server) await new Promise((resolve) => server!.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  const echo: Handler = ({ id, method, params }, reply) => {
    if (method === "system.ping") reply({ id, result: { version: "9.9.9", pid: 77 } });
    else reply({ id, result: { echoed: method, params } });
  };

  it("repeats the trust checks when a writer reconnects after the helper restarts", async () => {
    await serve(echo);
    const writer = await connectWriter(socket, runtimeDir, uid);
    expect(await writer.get("A")).toEqual({ echoed: "notes.get", params: { id: "A" } });
    // Stop the helper: drop the open connection and the listener, then wait for the client to see it.
    const stopped = new Promise((resolve) => server!.close(resolve));
    for (const connection of connections) connection.destroy();
    await stopped;
    await new Promise((resolve) => setTimeout(resolve, 20));
    chmodSync(runtimeDir, 0o755);
    received = [];
    await serve(echo);
    const error = (await errorOf(writer.get("A"))) as AxiError;
    expect(error.code).toBe("HELPER_NOT_RUNNING");
    expect(error.suggestions).toEqual(["overnote-axi open"]);
    expect(received).toEqual([]);
    chmodSync(runtimeDir, 0o700);
    expect(await writer.get("B")).toEqual({ echoed: "notes.get", params: { id: "B" } });
    writer.close();
  });
});
