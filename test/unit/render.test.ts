import { describe, expect, it } from "vitest";

import { truncate } from "../../src/output/render.js";

describe("render", () => {
  it("counts and cuts in code points, never splitting an emoji", () => {
    const result = truncate("😀".repeat(4), false, 3);
    expect(result.total).toBe(4);
    expect(result.text.startsWith("😀😀😀\n")).toBe(true);
    expect(result.text).toContain("showing 3 of 4 markdown chars");
  });
});
