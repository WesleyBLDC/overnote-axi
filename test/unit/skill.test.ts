import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AxiError } from "../../src/errors.js";
import {
  buildSkill,
  installSkill,
  repoSkill,
  skillFile,
  skillInput,
  uninstallSkill,
} from "../../src/integrations/skill.js";
import { COMMANDS } from "../../src/registry.js";
import { tempHome, type TempHome } from "../fixtures/temp-home.js";

const INSTALLED = '"/opt/node/bin/node" "/opt/overnote-axi/dist/overnote-axi.js"';

describe("buildSkill", () => {
  const skill = repoSkill();

  it("never invokes the CLI through npx (the npm name is not published or owned)", () => {
    expect(skill).not.toMatch(/npx\s+(-y\s+)?overnote-axi/);
  });

  it("gives every example a real command and flags it declares", async () => {
    const block = skill.slice(skill.indexOf("```sh\n") + 6, skill.indexOf("```", skill.indexOf("```sh\n") + 6));
    const lines = block.split("\n").filter((line) => line.startsWith("overnote-axi"));
    expect(lines.length).toBeGreaterThan(4);
    for (const line of lines) {
      const [, name = "home", ...rest] = line.split(" ");
      const entry = COMMANDS.find((candidate) => candidate.name === name);
      expect(entry, line).toBeDefined();
      const { command } = await entry!.load();
      const declared = new Set(command.flags.map((flag) => flag.name));
      for (const word of rest)
        if (word.startsWith("--")) expect(declared.has(word.slice(2)), `${line}: ${word}`).toBe(true);
    }
  });
});

describe("installSkill and uninstallSkill", () => {
  let temp: TempHome;
  beforeEach(() => {
    temp = tempHome();
  });
  afterEach(() => temp.remove());

  const content = () => buildSkill(skillInput(INSTALLED));

  it("never overwrites or removes a SKILL.md a person wrote", () => {
    const file = skillFile(temp.home);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "# my own notes skill\n");
    for (const attempt of [() => installSkill(temp.home, content()), () => uninstallSkill(temp.home)]) {
      try {
        attempt();
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(AxiError);
        expect((error as AxiError).code).toBe("IO_ERROR");
      }
    }
    expect(readFileSync(file, "utf8")).toBe("# my own notes skill\n");
  });
});
