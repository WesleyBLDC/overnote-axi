import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { NotesReader } from "../../src/domain/types.js";
import { AxiError } from "../../src/errors.js";
import { openReader, ReadOnlyNotesDb } from "../../src/store/readonly-db.js";
import { createNotesDb, type NotesDbFixture } from "../fixtures/notes-db.js";

const COPIED_HINT =
  "This install is a copy: in the overnote-axi checkout it was built from, run git pull --ff-only, npm run build, then npm install -g . (see the README)";

function code(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof AxiError ? error.code : "raw";
  }
}

/** The AxiError openReader throws on `file`. */
function openError(file: string, binPath?: string): AxiError {
  try {
    openReader(file, binPath)?.close();
  } catch (error) {
    expect(error).toBeInstanceOf(AxiError);
    return error as AxiError;
  }
  return expect.unreachable("openReader did not throw");
}

describe("openReader", () => {
  let fixture: NotesDbFixture;
  afterEach(() => fixture?.cleanup());

  it("opens read-only: writes fail even through the raw connection", () => {
    fixture = createNotesDb();
    fixture.add({ body: "hello" });
    fixture.close();
    const reader = openReader(fixture.database)!;
    expect(reader).toBeInstanceOf(ReadOnlyNotesDb);
    expect(reader.schemaVersion()).toBe(1);
    const db = (reader as unknown as { db: { exec(sql: string): void } }).db;
    expect(() => db.exec("DELETE FROM notes")).toThrow();
    expect(reader.counts().live).toBe(1);
    reader.close();
    reader.close();
  });

  it("refuses a newer schema without a required column, naming it, with the update hint", () => {
    fixture = createNotesDb({ userVersion: 4 });
    fixture.exec("ALTER TABLE notes DROP COLUMN text_fold");
    fixture.close();
    const error = openError(fixture.database, "/nonexistent/overnote-axi/dist/overnote-axi.js");
    expect(error.code).toBe("DATABASE_ERROR");
    expect(error.message).toBe("the notes database (schema 4) lacks columns this overnote-axi reads");
    expect(error.details).toEqual({ schema: 4, missing: "notes.text_fold" });
    expect(error.suggestions).toEqual(["overnote-axi status", COPIED_HINT]);
  });

  it("refuses a file that is not an Overnote database or not SQLite at all", () => {
    fixture = createNotesDb({ noSchema: true });
    fixture.close();
    expect(code(() => openReader(fixture.database))).toBe("DATABASE_ERROR");
    const junk = path.join(fixture.supportDir, "junk.sqlite");
    writeFileSync(junk, "this is not a database, just text that is long enough to have a header");
    expect(code(() => openReader(junk))).toBe("DATABASE_ERROR");
    const dir = path.join(fixture.supportDir, "dir.sqlite");
    mkdirSync(dir);
    expect(code(() => openReader(dir))).toBe("DATABASE_ERROR");
  });
});

describe("ReadOnlyNotesDb queries", () => {
  let fixture: NotesDbFixture;
  let reader: NotesReader;
  const open = () => {
    reader = openReader(fixture.database)!;
    return reader;
  };

  beforeEach(() => {
    fixture = createNotesDb();
  });
  afterEach(() => {
    reader?.close();
    fixture.cleanup();
  });

  it("lists in app order: pins first, then the order column desc, then id", () => {
    const old = fixture.add({ body: "old", updatedAt: 100, createdAt: 900, lastAccessedAt: 500 });
    const fresh = fixture.add({ body: "fresh", updatedAt: 300, createdAt: 100, lastAccessedAt: null });
    const pinB = fixture.add({ body: "pin b", pinned: 2000, updatedAt: 1 });
    const pinA = fixture.add({ body: "pin a", pinned: 1000, updatedAt: 2 });
    const tieX = fixture.add({
      id: "01JAB00000ZZZZZZZZZZZZZZZ1",
      body: "tie",
      updatedAt: 200,
      createdAt: 1,
      lastAccessedAt: 1,
    });
    const tieY = fixture.add({
      id: "01JAB00000ZZZZZZZZZZZZZZZ0",
      body: "tie",
      updatedAt: 200,
      createdAt: 1,
      lastAccessedAt: 1,
    });
    fixture.add({ body: "gone", deletedAt: 10, updatedAt: 999 });
    open();
    const ids = (order?: "updated" | "accessed" | "created") =>
      reader.list({ limit: 50, order }).items.map((n) => n.id);
    expect(ids()).toEqual([pinA.id, pinB.id, fresh.id, tieY.id, tieX.id, old.id]);
    expect(ids("created")).toEqual([pinA.id, pinB.id, old.id, fresh.id, tieY.id, tieX.id]);
    expect(ids("accessed")).toEqual([pinA.id, pinB.id, old.id, tieY.id, tieX.id, fresh.id]);
    const page = reader.list({ limit: 2, offset: 2 });
    expect(page.total).toBe(6);
    expect(page.items.map((n) => n.id)).toEqual([fresh.id, tieY.id]);
    expect(reader.list({ limit: 50, pinnedOnly: true })).toMatchObject({
      total: 2,
      items: [{ id: pinA.id }, { id: pinB.id }],
    });
    expect(reader.list({ limit: 0 })).toEqual({ items: [], total: 6 });
  });

  it("searches folded title and text, title hits first, then pins, then newest", () => {
    const textOnly = fixture.add({
      title: "Weekly sync",
      text: "Weekly sync\nWe moved the standup to 9:30 so Sam can join",
      updatedAt: 500,
    });
    const titleOld = fixture.add({ title: "Standup", text: "Standup\nnotes", updatedAt: 100 });
    const titleNew = fixture.add({ title: "Stándup two", text: "Stándup two", updatedAt: 200 });
    const pinnedText = fixture.add({ title: "Pinned", text: "Pinned\nSTANDUP later", pinned: 1000, updatedAt: 1 });
    fixture.add({ title: "Other", text: "Other\nnothing" });
    fixture.add({ title: "Trashed standup", text: "Trashed standup", deletedAt: 9 });
    open();
    const page = reader.search("  standup ", { limit: 10 });
    expect(page.total).toBe(4);
    expect(page.items.map((hit) => [hit.note.id, hit.titleMatch])).toEqual([
      [titleNew.id, true],
      [titleOld.id, true],
      [pinnedText.id, false],
      [textOnly.id, false],
    ]);
    expect(page.items[3]!.snippet).toBe("Weekly sync We moved the standup to 9:30 so Sam can join");
    expect(reader.search("standup", { limit: 1 })).toMatchObject({ total: 4, items: [{ note: { id: titleNew.id } }] });
    expect(reader.search("standup", { limit: 10, trashed: true }).items.map((hit) => hit.note.title)).toEqual([
      "Trashed standup",
    ]);
    expect(reader.search("   ", { limit: 10 })).toEqual({ items: [], total: 0 });
  });
});
