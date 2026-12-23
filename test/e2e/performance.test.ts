/**
 * The two timing budgets of docs/DESIGN.md section 10 that matter most, the session start hook and
 * a read on 1,000 notes, measured on the built binary over the `node -e 0` floor of this machine.
 * Load only ever adds time, so a path passes as soon as its fastest run is within budget. The
 * budget grows in proportion when starting node alone takes over 30 ms.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createNotesDb, type NotesDbFixture } from "../fixtures/notes-db.js";
import { buildBinary, isolatedEnv, timeNode, type BuiltBinary } from "./binary.js";

const MAX_RUNS = 20;
const QUIET_FLOOR_MS = 30;
const BUDGET_MS = 40;

describe("timing on 1,000 notes", () => {
  let binary: BuiltBinary;
  let db: NotesDbFixture;
  let target: string;

  beforeAll(() => {
    binary = buildBinary();
    db = createNotesDb();
    for (let i = 1; i <= 9; i += 1) db.add({ body: `Pinned ${i}\nbody of pin ${i}`, pinned: i * 1000 });
    for (let i = 1; i <= 991; i += 1) {
      const note = db.add({ body: `Note ${i}\n- [ ] task ${i}\n${"words for the preview column ".repeat(8)}` });
      if (i === 500) target = note.id;
    }
    db.close();
  });

  afterAll(() => {
    db?.cleanup();
    binary?.cleanup();
  });

  it.each([
    ["the hook payload", ["home", "--limit", "3", "--pinned-limit", "3"]],
    ["read", ["read", "<target>"]],
  ] as const)("answers %s within floor + 40 ms", (label, argv) => {
    const resolved = argv.map((arg) => (arg === "<target>" ? target : arg));
    const env = isolatedEnv(db.env());
    let floor = Number.POSITIVE_INFINITY;
    let ms = Number.POSITIVE_INFINITY;
    const allowed = () => BUDGET_MS * Math.max(1, floor / QUIET_FLOOR_MS);
    for (let run = 0; run < MAX_RUNS && !(ms - floor < allowed()); run += 1) {
      floor = Math.min(floor, timeNode(["-e", "0"], process.env).ms);
      const result = timeNode([binary.script, ...resolved], env);
      expect(result.code, label).toBe(0);
      ms = Math.min(ms, result.ms);
    }
    expect(ms - floor, label).toBeLessThan(allowed());
  });
});
