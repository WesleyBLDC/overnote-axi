import { describe, expect, it } from "vitest";

import { noteLink } from "@overnote/core/text";

import { extractNoteLinks, markdownNoteLink } from "../../src/domain/deeplink.js";

const A = "01JAB3K9QWAAAAAAAAAAAAAAAA";
const B = "01JA7Q2M1CBBBBBBBBBBBBBBBB";
const C = "01J9ZT4E8DCCCCCCCCCCCCCCCC";

describe("extractNoteLinks", () => {
  it("finds both link forms, in markdown links and bare in a sentence, in order and once each", () => {
    const markdown = [
      `See ${markdownNoteLink("Groceries [weekly]", A, "app")} and`,
      `[raw](raycast://extensions/wesleybldc/overnote/toggle-notes?context={"id": "${B.toLowerCase()}"})`,
      `again [dup](${noteLink(A, "extension")}), then overnote://note/${C}.`,
    ].join("\n");
    expect(extractNoteLinks(markdown)).toEqual([
      { id: A, label: "Groceries [weekly]" },
      { id: B, label: "raw" },
      { id: C, label: "" },
    ]);
  });

  it("ignores other links and mere mentions of an id", () => {
    const markdown = `mention ${A} [web](https://example.com) [app](overnote://note/short) [x](raycast://extensions/someone/else/toggle-notes?context=%7B%7D)`;
    expect(extractNoteLinks(markdown)).toEqual([]);
  });
});
