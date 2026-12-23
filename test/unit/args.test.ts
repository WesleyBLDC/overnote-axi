import { describe, expect, it } from "vitest";

import { parseArgs } from "../../src/args.js";
import type { CommandSpec } from "../../src/command.js";
import { AxiError } from "../../src/errors.js";

const spec: CommandSpec = {
  name: "demo",
  positionals: [{ name: "<note>", description: "A note", required: true }],
  flags: [
    { name: "limit", type: "number", value: "<n>", min: 1, max: 10, description: "Rows" },
    { name: "full", type: "boolean", description: "All of it" },
    { name: "content", type: "string", value: "<md>", description: "Markdown" },
    { name: "fields", type: "list", value: "<a,b>", choices: ["id", "title"], description: "Columns" },
    { name: "sort", type: "string", value: "<s>", choices: ["updated", "created"], description: "Order" },
  ],
  renamed: [{ name: "body", hint: "Use --content instead" }],
  examples: ["overnote-axi demo current"],
  run: async () => ({ output: "" }),
};

function usageError(run: () => unknown): AxiError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AxiError);
    expect((error as AxiError).code).toBe("VALIDATION_ERROR");
    return error as AxiError;
  }
  throw new Error("expected a usage error");
}

describe("parseArgs", () => {
  it("parses both flag forms, booleans, lists and positionals", () => {
    const args = parseArgs(spec, ["n1", "--limit", "3", "--full", "--fields=id,title", "--content", "- [ ] task"]);
    expect(args.positionals).toEqual(["n1"]);
    expect(args.flags).toEqual({ limit: 3, full: true, fields: ["id", "title"], content: "- [ ] task" });
  });

  it("rejects unknown flags by name and lists the valid ones", () => {
    const error = usageError(() => parseArgs(spec, ["n1", "--limt", "3"]));
    expect(error.message).toBe("unknown flag --limt for demo (did you mean --limit?)");
    expect(error.suggestions[0]).toBe("overnote-axi demo n1 --limit 3");
    expect(error.suggestions[1]).toBe("valid flags for demo: --limit, --full, --content, --fields, --sort, --help");
    const far = usageError(() => parseArgs(spec, ["n1", "--zzzzzz"]));
    expect(far.message).toBe("unknown flag --zzzzzz for demo");
    expect(far.suggestions[0]).toBe("valid flags for demo: --limit, --full, --content, --fields, --sort, --help");
  });
});
