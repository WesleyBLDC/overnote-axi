/**
 * The pure rules of the write path: append and prepend no-op detection (src/markdown/compose.ts)
 * and the verify check after a write to the open note (MarkdownConverter.writeSurvived), the
 * latter against core's own mergeDocs, which is what an Overnote v2.14 editor runs.
 */
import { buildNoteContent, loadDoc, mergeDocs } from "@overnote/core";
import { describe, expect, it } from "vitest";

import { alreadyEdited } from "../../src/markdown/compose.js";
import { converter } from "../../src/markdown/convert.js";

describe("alreadyEdited", () => {
  const retry = (markdown: string, newText: string, oldText = "gone", all = false) =>
    alreadyEdited(markdown, newText, { oldText, all, normalizedNew: newText });

  it("refuses partial lines, repeats, --all, blank text, and an --old that is still there", () => {
    expect(retry("[x]", "x")).toBe(false);
    expect(retry("- [ ] call Sam", "Sam")).toBe(false);
    expect(retry("done\n\ndone", "done")).toBe(false);
    expect(retry("done\n\nundone", "done")).toBe(false);
    expect(retry("- [x] ship", "- [x] ship", "gone", true)).toBe(false);
    expect(retry("text", "  ")).toBe(false);
    expect(retry("old\n\nnew", "new", "old")).toBe(false);
  });
});

describe("writeSurvived", () => {
  const before = converter.fromMarkdown("Draft\n\nSecond");
  const written = converter.compose(before, "From the CLI", "append");
  const typed = converter.fromMarkdown("Draft mine\n\nSecond");

  function editorMerge(local: typeof typed) {
    const merge = mergeDocs(
      loadDoc(before.rawContent, before.text),
      loadDoc(local.rawContent, local.text),
      loadDoc(written.rawContent, written.text),
    );
    return { merge, after: buildNoteContent(merge.doc) };
  }

  it("is true when a merging editor (Overnote v2.14) saved typing around the write", () => {
    const { merge, after } = editorMerge(typed);
    expect(merge.conflicted).toBe(false);
    expect(after.markdown).toBe("Draft mine\n\nSecond\n\nFrom the CLI");
    expect(converter.writeSurvived(before, written, after)).toBe(true);
  });

  it("is false when an older editor dropped an appended copy of a block that already existed", () => {
    const repeated = converter.fromMarkdown("# Todo\n\n---\n\nbody");
    const appended = converter.compose(repeated, "---", "append");
    expect(appended.markdown).toBe("# Todo\n\n---\n\nbody\n\n---");
    expect(converter.writeSurvived(repeated, appended, repeated)).toBe(false);
    expect(converter.writeSurvived(repeated, appended, appended)).toBe(true);
  });
});
