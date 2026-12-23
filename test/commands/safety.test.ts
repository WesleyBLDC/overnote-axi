/**
 * Data safety rules of the write commands (docs/DESIGN.md section 3.1), on the in-memory fakes so
 * they run without the helper: stale writes, lossy rewrites, retries, the open note, and permanent
 * deletion.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { axiError } from "../../src/errors.js";
import { converter } from "../../src/markdown/convert.js";
import { assertIsolated } from "../fixtures/guard.js";
import { harness, splitLines, type Harness } from "./write-helpers.js";

let h: Harness;
let dir: string;

/** Makes another note the one Overnote shows, so writes to the test note skip the verify step. */
function openElsewhere(): void {
  h.fakes.store.currentNoteId = h.seed("Open elsewhere").id;
}

beforeEach(() => {
  h = harness();
  dir = mkdtempSync(path.join(os.tmpdir(), "overnote-axi-content-"));
  assertIsolated(dir);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const unknownNode = { type: "futureWidget", attrs: { payload: 42 } };
const collapsedToggle = {
  type: "list",
  attrs: { kind: "toggle", order: null, checked: false, collapsed: true },
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Details" }] },
    { type: "paragraph", content: [{ type: "text", text: "hidden" }] },
  ],
};

/** A note whose stored document holds blocks markdown cannot express. */
function seedLossy(markdown: string, extra: object[]) {
  const base = converter.fromMarkdown(markdown);
  const doc = JSON.parse(base.rawContent) as { content: object[] };
  return h.fakes.store.add({
    ...base,
    rawContent: JSON.stringify({ type: "doc", content: [...doc.content, ...extra] }),
  });
}

describe("create", () => {
  it("keeps current on the note it named, restoring it after an older helper moved it", async () => {
    const shown = h.seed("Shown in the panel");
    h.fakes.store.currentNoteId = shown.id;
    const { code, out } = await h.run(["create", "--content", "Agent note"]);
    expect(code).toBe(0);
    expect(h.fakes.store.currentNoteId).toBe(shown.id);
    expect(h.writes()).toEqual(["create", "setCurrentNote"]);
    expect(out).not.toContain("warning");

    // A fixed helper leaves current alone, so nothing is restored.
    h.fakes.store.newNotesBecomeCurrent = false;
    await h.run(["create", "--content", "Second"]);
    expect(h.fakes.store.currentNoteId).toBe(shown.id);
    expect(h.writes()).toEqual(["create", "setCurrentNote", "create"]);

    // --open shows the new note, so it stays current.
    const opened = await h.run(["create", "--content", "Shown now", "--open"]);
    expect(h.fakes.store.currentNoteId).toBe(/id: ([0-9A-Z]{26})/.exec(opened.out)?.[1]);
  });

  it("names the created note when pinning it fails, so a retry does not create a second one", async () => {
    h.fakes.store.failNext("pin", axiError("Overnote did not answer notes.pin in time; retry once", "HELPER_TIMEOUT"));
    const { code, out } = await h.run(["create", "--content", "Pin me", "--pin"]);
    expect(code).toBe(1);
    const created = h.fakes.store.live()[0]!;
    expect(out).toContain(`created ${created.id}, but pinning it failed`);
    expect(out).toContain("code: HELPER_TIMEOUT");
    expect(out).toContain(`id: ${created.id}`);
    expect(out).toContain(`overnote-axi pin ${created.id}`);
    expect(h.fakes.store.live()).toHaveLength(1);
  });
});

describe("update", () => {
  it("appends by default and keeps every stored block, including ones markdown cannot express", async () => {
    const note = seedLossy("# Plan\n\nfirst", [unknownNode, collapsedToggle]);
    openElsewhere();
    const readAt = note.updatedAt;
    const { code, out } = await h.run(["update", note.id, "--content", "- [ ] call Sam"]);
    expect(code).toBe(0);
    const stored = h.stored(note.id);
    const blocks = (JSON.parse(stored.rawContent) as { content: { type: string; attrs?: { collapsed?: boolean } }[] })
      .content;
    expect(blocks[2]).toEqual(unknownNode);
    expect(blocks[3]?.attrs?.collapsed).toBe(true);
    expect(stored.markdown.endsWith("- [ ] call Sam")).toBe(true);
    expect(out).toBe(
      [
        "updated:",
        `  id: ${note.id}`,
        "  title: Plan",
        "  mode: append",
        `  chars: ${Array.from(stored.text).length}`,
        `  updatedAt: ${stored.updatedAt}`,
        "",
      ].join("\n"),
    );
    // The write carried the stale write token it had just read.
    const update = h.fakes.writer.calls.find((call) => call.method === "update")?.args[0] as {
      expectedUpdatedAt: number;
    };
    expect(update.expectedUpdatedAt).toBe(readAt);
  });

  it("is a no-op when the note already ends or starts with the addition, after normalization", async () => {
    const note = h.seed("# List\n\n- milk");
    const append = await h.run(["update", note.id, "--content", "* milk"]);
    expect(append.code).toBe(0);
    expect(append.out).toContain("  result: (no-op; the note already ends with this content)\n");
    const prepend = await h.run(["update", note.id, "--prepend", "--content", "* milk"]);
    expect(prepend.out).toContain("  result: (no-op; the note already starts with this content)\n");
    const top = await h.run(["update", note.id, "--top", "--content", "# List"]);
    expect(top.out).toContain("  result: (no-op; the note already starts with this content)\n");
    expect(h.writes()).toEqual([]);
  });

  it("refuses --replace without --expected-updated-at, and two modes, as usage errors", async () => {
    const note = h.seed("text");
    const missing = await h.run(["update", note.id, "--replace", "--content", "x"]);
    expect(missing.code).toBe(2);
    expect(missing.out).toContain(`overnote-axi read ${note.id} --meta`);
    const both = await h.run(["update", note.id, "--append", "--prepend", "--content", "x"]);
    expect(both.code).toBe(2);
    expect(both.out).toContain("choose one of --append, --prepend, --top, --replace");
    const empty = await h.run(["update", note.id]);
    expect(empty.code).toBe(2);
    expect(empty.out).toContain("update needs content");
    expect(h.writes()).toEqual([]);
  });

  it("refuses a lossy --replace with LOSSY_REWRITE unless --allow-loss", async () => {
    const note = seedLossy("keep", [collapsedToggle]);
    openElsewhere();
    const argv = ["update", note.id, "--replace", "--content", "x", "--expected-updated-at", String(note.updatedAt)];
    const refused = await h.run(argv);
    expect(refused.code).toBe(1);
    expect(splitLines(refused.out)).toEqual([
      "error: rewriting this note through markdown would lose stored content; nothing was written (appending with update keeps every block)",
      "code: LOSSY_REWRITE",
      "losses: collapsed-toggle",
      "help[2]:",
      `  overnote-axi update ${note.id} --content "<markdown>"`,
      "  Repeat the same update with --allow-loss to write anyway",
    ]);
    expect(h.writes()).toEqual([]);

    const forced = await h.run([...argv, "--allow-loss"]);
    expect(forced.code).toBe(0);
    expect(h.stored(note.id).markdown).toBe("x");
  });

  it("fails STALE_WRITE when --expected-updated-at is old, and writes nothing", async () => {
    const note = h.seed("text");
    const { code, out } = await h.run(["update", note.id, "--content", "more", "--expected-updated-at", "5"]);
    expect(code).toBe(1);
    expect(out).toContain("code: STALE_WRITE");
    expect(out).toContain(`updatedAt: ${note.updatedAt}`);
    expect(out).toContain(`overnote-axi read ${note.id}`);
    expect(h.writes()).toEqual([]);
  });

  it("fails STALE_WRITE when the note changes between the fresh read and the write", async () => {
    const note = h.seed("text");
    const { writer, store } = h.fakes;
    const realGet = writer.get.bind(writer);
    writer.get = async (id) => {
      const fresh = await realGet(id);
      store.notes.get(id)!.updatedAt += 50; // another writer lands right after the read
      return fresh;
    };
    const { code, out } = await h.run(["update", note.id, "--content", "more"]);
    expect(code).toBe(1);
    expect(out).toContain("code: STALE_WRITE");
    expect(h.stored(note.id).markdown).toBe("text");
  });

  it("refuses a note in Recently Deleted, and one trashed after it was resolved", async () => {
    const trashed = h.seed("gone", { deletedAt: 1 });
    const first = await h.run(["update", trashed.id, "--content", "x"]);
    expect(first.out).toContain("code: NOTE_TRASHED");
    expect(first.out).toContain(`overnote-axi recover ${trashed.id}`);

    const note = h.seed("live");
    const { writer, store } = h.fakes;
    const realGet = writer.get.bind(writer);
    writer.get = async (id) => {
      store.notes.get(id)!.deletedAt = 99;
      return realGet(id);
    };
    const second = await h.run(["update", note.id, "--content", "x"]);
    expect(second.code).toBe(1);
    expect(second.out).toContain("code: NOTE_TRASHED");
    expect(h.writes()).toEqual([]);
  });
});

describe("writes to the note open in Overnote", () => {
  it("fails OVERWRITTEN_BY_EDITOR when the editor saves its own version over the write", async () => {
    const note = h.seed("Draft");
    h.fakes.store.currentNoteId = note.id;
    const typed = converter.fromMarkdown("Draft mine");
    const { code, out } = await h.run(["update", note.id, "--content", "From the CLI"], {
      // An editor older than v2.14: its pending save lands during the verify window and wins.
      sleep: async () => {
        Object.assign(h.stored(note.id), typed, { updatedAt: h.stored(note.id).updatedAt + 10 });
      },
    });
    expect(code).toBe(1);
    expect(out).toContain("code: OVERWRITTEN_BY_EDITOR");
    expect(out).toContain(`overnote-axi read ${note.id}`);
  });

  it("passes when the editor merges its edits with the write, and prints the newest updatedAt", async () => {
    const note = h.seed("Draft");
    h.fakes.store.currentNoteId = note.id;
    const { code, out } = await h.run(["update", note.id, "--content", "From the CLI"], {
      // A v2.14 editor: it merges the person's typing into the written note and saves the merge.
      sleep: async () => {
        const stored = h.stored(note.id);
        const merged = converter.edit(stored, "Draft", "Draft mine", false);
        if (merged.status !== "ok") throw new Error("merge setup failed");
        Object.assign(stored, merged.content, { updatedAt: stored.updatedAt + 10 });
      },
    });
    expect(code).toBe(0);
    expect(h.stored(note.id).markdown).toBe("Draft mine\n\nFrom the CLI");
    expect(out).toContain(`updatedAt: ${h.stored(note.id).updatedAt}`);
    expect(out).toContain("warning:");
  });
});

describe("edit", () => {
  it("is a no-op when the same edit is retried after it landed", async () => {
    const note = h.seed("- [ ] ship\n- [ ] test");
    const first = await h.run(["edit", note.id, "--old", "- [ ] ship", "--new", "- [x] ship"]);
    expect(first.code).toBe(0);
    const retry = await h.run(["edit", note.id, "--old", "- [ ] ship", "--new", "- [x] ship"]);
    expect(retry.code).toBe(0);
    expect(retry.out).toContain(
      "  result: (no-op; already applied since --old is gone and --new is there once as whole lines)\n",
    );
    expect(h.writes()).toEqual(["update"]);
    // Deleting text has nothing to find on a retry, so it still reports TEXT_NOT_FOUND.
    await h.run(["edit", note.id, "--old", "\n- [ ] test", "--new="]);
    const again = await h.run(["edit", note.id, "--old", "\n- [ ] test", "--new="]);
    expect(again.out).toContain("code: TEXT_NOT_FOUND");
  });

  it("refuses a lossy block edit unless --allow-loss", async () => {
    const note = seedLossy("intro", [collapsedToggle]);
    const refused = await h.run(["edit", note.id, "--old", "hidden", "--new", "shown"]);
    expect(refused.out).toContain("code: LOSSY_REWRITE");
    expect(refused.out).toContain("losses: collapsed-toggle");
    const forced = await h.run(["edit", note.id, "--old", "hidden", "--new", "shown", "--allow-loss"]);
    expect(forced.code).toBe(0);
    expect(h.stored(note.id).markdown).toContain("shown");
  });

  it("honors --expected-updated-at", async () => {
    const note = h.seed("x");
    const { out } = await h.run(["edit", note.id, "--old", "x", "--new", "y", "--expected-updated-at", "1"]);
    expect(out).toContain("code: STALE_WRITE");
  });
});

describe("delete and recover", () => {
  it("erases with --permanent and a full id, trashing a live note first", async () => {
    const note = h.seed("Doomed");
    const { code, out } = await h.run(["delete", note.id, "--permanent"]);
    expect(code).toBe(0);
    expect(out).toBe(`deleted: ${note.id} Doomed (erased permanently)\n`);
    expect(h.fakes.store.notes.has(note.id)).toBe(false);
    expect(h.writes()).toEqual(["trash", "permanentlyDelete"]);
  });

  it("refuses a fragment, a title, and current with --permanent, naming the full id but never hinting the erase", async () => {
    const note = h.seed("Exact");
    const fragment = await h.run(["delete", note.id.slice(-8), "--permanent"]);
    expect(fragment.code).toBe(2);
    expect(fragment.out).toContain(`'${note.id.slice(-8)}' is ${note.id} Exact`);
    expect(fragment.out).toContain(`overnote-axi read ${note.id} --meta`);
    expect(fragment.out).not.toMatch(/help[^]*--permanent/);

    const title = await h.run(["delete", "title:Exact", "--permanent"]);
    expect(title.code).toBe(2);
    expect(title.out).toContain(`is ${note.id} Exact`);
    expect(title.out).not.toMatch(/help[^]*--permanent/);

    const current = await h.run(["delete", "current", "--permanent"]);
    expect(current.code).toBe(2);
    expect(current.out).toContain("does not accept current");
    expect(h.writes()).toEqual([]);
    expect(h.fakes.store.notes.has(note.id)).toBe(true);
  });

  it("does not erase when the helper does not confirm the note is in Recently Deleted", async () => {
    const note = h.seed("Stubborn");
    const { writer } = h.fakes;
    writer.trash = async () => undefined;
    const { code, out } = await h.run(["delete", note.id, "--permanent"]);
    expect(code).toBe(1);
    expect(out).toContain("code: HELPER_ERROR");
    expect(h.fakes.store.notes.has(note.id)).toBe(true);
  });
});

describe("trash", () => {
  it("empties with --empty --permanent, guarded by --expected-count", async () => {
    h.seed("a", { deletedAt: 1 });
    h.seed("b", { deletedAt: 2 });
    const live = h.seed("kept");

    const stale = await h.run(["trash", "--empty", "--permanent", "--expected-count", "1"]);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain("code: STALE_WRITE");
    expect(stale.out).toContain("count: 2");
    expect(splitLines(stale.out).slice(-2)).toEqual(["help[1]:", "  overnote-axi trash"]);
    expect(h.writes()).toEqual([]);

    const emptied = await h.run(["trash", "--empty", "--permanent", "--expected-count", "2"]);
    expect(emptied).toMatchObject({ code: 0, out: "emptied: 2 notes erased\n" });
    expect([...h.fakes.store.notes.keys()]).toEqual([live.id]);

    const again = await h.run(["trash", "--empty", "--permanent"]);
    expect(again.out).toBe("emptied: 0 notes erased (no-op; Recently Deleted is empty)\n");
    expect(h.writes()).toEqual(["emptyTrash"]);
  });

  it("never offers a --permanent command in a hint", async () => {
    h.seed("a", { deletedAt: 1 });
    for (const argv of [
      ["trash"],
      ["trash", "--empty"],
      ["trash", "--empty", "--permanent", "--expected-count", "7"],
      ["trash", "--empty", "--limit", "1"],
      ["trash", "--permanent"],
    ]) {
      const { out } = await h.run(argv);
      const help = out.slice(out.indexOf("help["));
      expect(help).not.toContain("--permanent");
    }
  });
});
