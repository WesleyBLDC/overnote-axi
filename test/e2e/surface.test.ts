/**
 * The built binary without a helper (docs/DESIGN.md section 11): help, a usage error, no database,
 * a stopped helper, output piped into a reader that closes early, the session hook payload, and a
 * socket that never answers. Reads use a fixture database in a temp support dir.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { COMMANDS } from "../../src/registry.js";
import manifest from "../../package.json" with { type: "json" };
import { assertIsolated } from "../fixtures/guard.js";
import { createNotesDb, type NotesDbFixture } from "../fixtures/notes-db.js";
import { buildBinary, outputLines, runBinary, runIntoHead, type BuiltBinary } from "./binary.js";

const HOOK = ["home", "--limit", "3", "--pinned-limit", "3"];

let binary: BuiltBinary;

beforeAll(() => {
  binary = buildBinary();
});

afterAll(() => {
  binary?.cleanup();
});

describe("the built binary", () => {
  it("prints its version, and help for every command from its own chunk", async () => {
    expect(await runBinary(binary, ["--version"])).toMatchObject({
      code: 0,
      stdout: `${manifest.version}\n`,
      stderr: "",
    });
    const helps = await Promise.all(COMMANDS.map((entry) => runBinary(binary, [entry.name, "--help"])));
    for (const [index, result] of helps.entries()) {
      expect(result).toMatchObject({ code: 0, stderr: "" });
      expect(result.stdout).toMatch(new RegExp(`^usage: overnote-axi ${COMMANDS[index]!.name}\\b`));
    }
  });

  it("exits 2 on a usage error and 1 without a database, while home still exits 0", async () => {
    const usage = await runBinary(binary, ["lsit"]);
    expect(usage).toMatchObject({ code: 2, stderr: "" });
    expect(usage.stdout).toContain("\ncode: VALIDATION_ERROR\n");
    const list = await runBinary(binary, ["list"]);
    expect(list).toMatchObject({ code: 1, stderr: "" });
    expect(list.stdout).toContain("code: DATABASE_NOT_FOUND\n");
    expect(await runBinary(binary, HOOK)).toMatchObject({ code: 0, stderr: "" });
  });
});

describe("with notes and no helper", () => {
  let db: NotesDbFixture;

  beforeAll(() => {
    db = createNotesDb();
    for (let i = 1; i <= 9; i += 1) db.add({ body: `Pinned ${i}\nbody of pin ${i}`, pinned: i * 1000 });
    for (let i = 1; i <= 600; i += 1) db.add({ body: `Note ${i}\n${"words for the preview column ".repeat(5)}` });
  });

  afterAll(() => db?.cleanup());

  it("refuses writes, keeps reads working, and keeps the hook payload within 24 lines", async () => {
    const write = await runBinary(binary, ["pin", "current"], { env: db.env() });
    expect(write.code).toBe(1);
    expect(write.stdout).toContain("code: HELPER_NOT_RUNNING\n");
    const home = await runBinary(binary, HOOK, { env: db.env() });
    expect(home).toMatchObject({ code: 0, stderr: "" });
    expect(outputLines(home.stdout).length).toBeLessThanOrEqual(24);
  });

  it("exits 0 with nothing on stderr when the reader closes early", () => {
    const list = runIntoHead(binary, ["list", "--limit", "500", "--fields", "id,title,preview"], 64, db.env());
    expect(list).toMatchObject({ code: 0, stderr: "" });
    expect(list.head).toHaveLength(64);
  });
});

describe("a helper socket that accepts and never answers", () => {
  let db: NotesDbFixture;
  let root: string;
  let server: net.Server;
  let env: Record<string, string>;

  beforeAll(async () => {
    db = createNotesDb();
    db.add({ body: "Standup" });
    // A short real path: a Unix socket path must stay under 104 bytes on macOS.
    root = realpathSync(mkdtempSync("/tmp/onx-hang-"));
    const runtimeDir = path.join(root, "run");
    assertIsolated(runtimeDir, "hanging runtime dir");
    mkdirSync(runtimeDir, { mode: 0o700 });
    chmodSync(runtimeDir, 0o700);
    server = net.createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(path.join(runtimeDir, "helper.sock"), resolve));
    env = { ...db.env(), OVERNOTE_RUNTIME_DIR: runtimeDir };
  });

  afterAll(() => {
    // The CLI processes have exited, so their connections are closed; do not wait on close().
    server?.close();
    rmSync(root, { recursive: true, force: true });
    db?.cleanup();
  });

  it("still prints home, and times out a write with HELPER_TIMEOUT", async () => {
    const home = await runBinary(binary, HOOK, { env });
    expect(home).toMatchObject({ code: 0, stderr: "" });
    expect(home.stdout).toContain("  helper: not answering");
    const write = await runBinary(binary, ["pin", "current"], { env });
    expect(write).toMatchObject({ code: 1, stderr: "" });
    expect(write.stdout).toContain("code: HELPER_TIMEOUT\n");
  });
});
