// The checks before a commit. A step that passes prints one line; one that fails prints its output.
//
//   npm run check        every step, and the gate for a pull request
//   npm run check:fast   the everyday loop: every step but the build and the built binary tests
//
// Steps run side by side, except the timing budgets, which run alone at the end so that no other
// step slows them down.
import { spawn } from "node:child_process";
import path from "node:path";

import { repoRoot } from "./overnote-dir.mjs";
import "./link-overnote.mjs";

const fast = process.argv.includes("--fast");
const TIMING = "test/e2e/performance.test.ts";

const together = [
  ["format", "prettier --check ."],
  ["lint", "oxlint --deny-warnings"],
  ["types", "tsc --noEmit"],
  ["skill", "node scripts/build-skill.mjs --check"],
  ["tests", `vitest run --exclude '${fast ? "test/e2e/**" : TIMING}'`],
  ...(fast ? [] : [["build", "node scripts/build.mjs"]]),
];
const alone = fast ? [] : [["timing", `vitest run ${TIMING}`]];

const env = { ...process.env, PATH: `${path.join(repoRoot, "node_modules", ".bin")}:${process.env.PATH}` };
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)}s`;

/** Runs one step to its end; resolves with whether it passed. */
function run([name, command]) {
  const since = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: repoRoot, env, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding("utf8").on("data", (text) => (output += text));
    child.once("close", (code) => {
      console.log(`${code === 0 ? "ok    " : "FAILED"} ${name} ${seconds(since)}`);
      if (code !== 0) console.log(`$ ${command}\n${output}`);
      resolve(code === 0);
    });
  });
}

const started = Date.now();
const results = await Promise.all(together.map(run));
for (const step of alone) if (results.every(Boolean)) results.push(await run(step));
const passed = results.every(Boolean);
console.log(`${passed ? "all checks passed" : "checks FAILED"} in ${seconds(started)}`);
process.exitCode = passed ? 0 : 1;
