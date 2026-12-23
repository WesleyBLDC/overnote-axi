/**
 * The performance budget of docs/DESIGN.md section 10, measured on the built binary relative to
 * the `node -e 0` floor of this machine: the version fast path, help, the read commands on 1,000
 * notes, content writes, and organize writes against the real OvernoteHelper.
 *
 * Load on the machine only ever adds time, so the fastest run is the best estimate of the real
 * cost: after MIN_RUNS a path passes as soon as its fastest run is within budget, and it fails when
 * MAX_RUNS runs never are. Its floor is the fastest `node -e 0`, sampled before each of those runs.
 * The budgets hold for a floor of QUIET_FLOOR_MS or less; on a busier machine, where starting node
 * alone takes longer, they grow in proportion.
 *
 * Set OVERNOTE_AXI_PERF_REPORT=1 to print the measured numbers.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createNotesDb, type NotesDbFixture } from "../fixtures/notes-db.js";
import { HELPER_MISSING, helperBinary, startTempHelper, type TempHelper } from "../fixtures/temp-helper.js";
import { buildBinary, isolatedEnv, runBinary, timeNode, type BuiltBinary } from "./binary.js";

const MIN_RUNS = 3;
const MAX_RUNS = 20;
const QUIET_FLOOR_MS = 30;
const BUDGET_MS = {
  version: 10,
  help: 20,
  read: 40,
  contentWrite: 150,
  organizeWrite: 60,
} as const;

const report: string[] = [];
let binary: BuiltBinary;

/** Runs the built CLI with `argvFor(run)` until its fastest run is within the floor + `budget`. */
function expectWithin(
  label: string,
  budget: number,
  argvFor: (run: number) => readonly string[],
  env: Readonly<Record<string, string>> = {},
): void {
  const processEnv = isolatedEnv(env);
  let floor = Number.POSITIVE_INFINITY;
  let ms = Number.POSITIVE_INFINITY;
  let run = 0;
  const allowed = () => budget * Math.max(1, floor / QUIET_FLOOR_MS);
  while (run < MIN_RUNS || (run < MAX_RUNS && ms - floor >= allowed())) {
    floor = Math.min(floor, timeNode(["-e", "0"], process.env).ms);
    const argv = argvFor(run++);
    const result = timeNode([binary.script, ...argv], processEnv);
    expect(result.code, argv.join(" ")).toBe(0);
    ms = Math.min(ms, result.ms);
  }
  report.push(
    `${label}: ${ms.toFixed(1)} ms, floor + ${(ms - floor).toFixed(1)} of ${allowed().toFixed(0)} (${run} runs)`,
  );
  expect(ms - floor, label).toBeLessThan(allowed());
}

beforeAll(() => {
  binary = buildBinary();
});

afterAll(() => {
  binary?.cleanup();
  if (process.env.OVERNOTE_AXI_PERF_REPORT === "1") console.log(report.join("\n"));
});

describe("startup without data", () => {
  it.each(["--version", "-v", "-V"])("answers %s within floor + 10 ms", (flag) => {
    expectWithin(flag, BUDGET_MS.version, () => [flag]);
  });

  it.each([["--help"], ["read", "--help"], ["update", "--help"], ["setup", "--help"]])(
    "prints %j within floor + 20 ms",
    (...argv) => {
      expectWithin(argv.join(" "), BUDGET_MS.help, () => argv);
    },
  );
});

describe("reads on 1,000 notes", () => {
  let db: NotesDbFixture;
  let target: string;

  beforeAll(() => {
    db = createNotesDb();
    for (let i = 1; i <= 9; i += 1) db.add({ body: `Pinned ${i}\nbody of pin ${i}`, pinned: i * 1000 });
    for (let i = 1; i <= 991; i += 1) {
      const note = db.add({ body: `Note ${i}\n- [ ] task ${i}\n${"words for the preview column ".repeat(8)}` });
      if (i === 500) target = note.id;
    }
    db.close();
  });

  afterAll(() => db?.cleanup());

  it.each([
    ["home", []],
    ["home (hook payload)", ["home", "--limit", "3", "--pinned-limit", "3"]],
    ["list", ["list"]],
    ["list --limit 200", ["list", "--limit", "200"]],
    ["search", ["search", "task 777"]],
    ["read", ["read", "<target>"]],
  ] as const)("%s within floor + 40 ms", (label, argv) => {
    const resolved = argv.map((arg) => (arg === "<target>" ? target : arg));
    expectWithin(label, BUDGET_MS.read, () => resolved, db.env());
  });
});

const available = helperBinary() !== null;
const title = "writes against the real helper";

describe.skipIf(!available)(available ? title : `${title} (skipped: ${HELPER_MISSING})`, () => {
  let helper: TempHelper;
  /** A note that is never the one Overnote shows, so content writes skip the verify wait. */
  let target: string;

  async function create(content: string): Promise<string> {
    const result = await runBinary(binary, ["create", "--content", content], { env: helper.env() });
    expect(result.code, result.stdout).toBe(0);
    const id = /\n {2}id: ([0-9A-Z]{26})\n/.exec(`\n${result.stdout}`)?.[1];
    if (!id) throw new Error(`no id in output:\n${result.stdout}`);
    return id;
  }

  beforeAll(async () => {
    helper = await startTempHelper();
    target = await create("Target\n\nalpha");
    // Newer than the target, so the target is never the fallback current note.
    const shown = await create("Shown");
    await helper.call("notes.setCurrentNote", { noteId: shown });
  });

  afterAll(async () => {
    await helper?.cleanup();
  });

  it("keeps the session hook within floor + 40 ms with the helper running", () => {
    expectWithin(
      "home (hook payload, helper running)",
      BUDGET_MS.read,
      () => ["home", "--limit", "3", "--pinned-limit", "3"],
      helper.env(),
    );
  });

  it("creates a note within floor + 150 ms", () => {
    expectWithin("create", BUDGET_MS.contentWrite, (run) => ["create", "--content", `Perf ${run}`], helper.env());
  });

  it("appends with update within floor + 150 ms", () => {
    expectWithin(
      "update",
      BUDGET_MS.contentWrite,
      (run) => ["update", target, "--content", `- line ${run}`],
      helper.env(),
    );
  });

  it("edits a block within floor + 150 ms", () => {
    const words = ["alpha", "beta"] as const;
    const argvFor = (run: number) => ["edit", target, "--old", words[run % 2]!, "--new", words[(run + 1) % 2]!];
    expectWithin("edit", BUDGET_MS.contentWrite, argvFor, helper.env());
  });

  it("pins and unpins within floor + 60 ms", () => {
    expectWithin(
      "pin/unpin",
      BUDGET_MS.organizeWrite,
      (run) => [run % 2 === 0 ? "pin" : "unpin", target],
      helper.env(),
    );
  });

  it("deletes and recovers within floor + 60 ms", () => {
    expectWithin(
      "delete/recover",
      BUDGET_MS.organizeWrite,
      (run) => [run % 2 === 0 ? "delete" : "recover", target],
      helper.env(),
    );
  });
});
