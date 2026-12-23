import { describe, expect, it } from "vitest";

import { encode, encodePrimitive } from "../../src/output/toon.js";

describe("encode", () => {
  it("writes uniform object arrays in tabular form", () => {
    expect(
      encode({
        notes: [
          { id: "01A", title: "Fix auth bug", chars: 12 },
          { id: "01B", title: "Plan, then ship", chars: 0 },
        ],
      }),
    ).toBe(["notes[2]{id,title,chars}:", "  01A,Fix auth bug,12", '  01B,"Plan, then ship",0'].join("\n"));
  });
});

describe("encodePrimitive quoting", () => {
  it.each([
    ["", '""'],
    [" padded", '" padded"'],
    ["true", '"true"'],
    ["42", '"42"'],
    ["a:b", '"a:b"'],
    ["- item", '"- item"'],
    ["#tag", '"#tag"'],
    ["[x]", '"[x]"'],
    ["line\nbreak", '"line\\nbreak"'],
    ['say "hi"', '"say \\"hi\\""'],
    ["plain words ok", "plain words ok"],
    ["émoji 🎉", "émoji 🎉"],
  ])("%j encodes as %s", (input, expected) => {
    expect(encodePrimitive(input)).toBe(expected);
  });
});
