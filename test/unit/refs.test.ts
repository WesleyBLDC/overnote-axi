import { describe, expect, it } from "vitest";

import { AxiError } from "../../src/errors.js";
import { MAX_CANDIDATES, parseRef, resolveNote, SUFFIX_ADVICE } from "../../src/store/refs.js";
import { createFakes, type Fakes } from "../fixtures/fakes.js";

const ID = "01JAB3K9QWAAAAAAAAAAAAAAAA";

function failure(run: () => unknown): AxiError {
  try {
    run();
  } catch (error) {
    if (error instanceof AxiError) return error;
    throw error;
  }
  throw new Error("expected an AxiError");
}

describe("parseRef", () => {
  it("parses every accepted form", () => {
    expect(parseRef("current")).toEqual({ kind: "current" });
    expect(parseRef(" CURRENT ")).toEqual({ kind: "current" });
    expect(parseRef(ID.toLowerCase())).toEqual({ kind: "id", id: ID });
    expect(parseRef("title:  Standup ")).toEqual({ kind: "title", title: "Standup" });
    expect(parseRef("Title:a:b")).toEqual({ kind: "title", title: "a:b" });
    expect(parseRef("3k9qwa")).toEqual({ kind: "fragment", fragment: "3K9QWA" });
  });
});

describe("resolveNote", () => {
  const live = { allowTrashed: false };
  const any = { allowTrashed: true };
  const setup = (): Fakes => createFakes();

  it("resolves current, falling back to the newest live note", () => {
    const { store, reader } = setup();
    expect(failure(() => resolveNote(reader, "current", any)).code).toBe("NOTE_NOT_FOUND");
    const pinned = store.add({ body: "pinned", pinned: 1000, updatedAt: 10 });
    const newest = store.add({ body: "newest", updatedAt: 500 });
    store.add({ body: "older", updatedAt: 100 });
    expect(resolveNote(reader, "current", live).id).toBe(newest.id);
    store.currentNoteId = pinned.id;
    expect(resolveNote(reader, "current", live).id).toBe(pinned.id);
    const trashed = store.add({ body: "trashed", deletedAt: 1 });
    store.currentNoteId = trashed.id;
    expect(resolveNote(reader, "current", live).id).toBe(newest.id);
  });

  it("resolves a unique fragment and lists at most 5 candidates when several match", () => {
    const { store, reader } = setup();
    const notes = Array.from({ length: 7 }, (_, i) => store.add({ body: `Note ${i}` }));
    expect(resolveNote(reader, notes[3]!.id.slice(-6), live).id).toBe(notes[3]!.id);
    const error = failure(() => resolveNote(reader, "01JAB00000", live));
    expect(error.code).toBe("AMBIGUOUS_NOTE");
    expect(error.message).toBe(`'01JAB00000' matches 7 notes; showing ${MAX_CANDIDATES}; ${SUFFIX_ADVICE}`);
    expect(error.suggestions).toEqual(["overnote-axi read <id>"]);
    expect(
      failure(() => resolveNote(reader, "01JAB00000", { allowTrashed: true, command: "delete" })).suggestions,
    ).toEqual(["overnote-axi delete <id>"]);
    const candidates = error.details.candidates as { id: string; title: string; state: string }[];
    expect(candidates).toHaveLength(MAX_CANDIDATES);
    expect(candidates[0]).toEqual({ id: notes[0]!.id, title: "Note 0", state: "live" });
    const missing = failure(() => resolveNote(reader, "ZZZZZZ", live));
    expect(missing.code).toBe("NOTE_NOT_FOUND");
    expect(missing.message).toBe("no note matches 'ZZZZZZ'");
    expect(missing.suggestions).toEqual(["overnote-axi list"]);
    expect(
      failure(() => resolveNote(reader, "ZZZZZZ", { allowTrashed: true, command: "recover" })).suggestions,
    ).toEqual(["overnote-axi trash"]);
  });
});
